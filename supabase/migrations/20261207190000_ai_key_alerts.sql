-- Alerts when an AI that LEAH or Pulse AI uses has no credit or its key stops
-- working. One row per AI and scope; the people who can fix it are notified
-- at most once a day while the problem lasts:
--   platform scope  -> platform Owner/Admins (Pulse AI's own keys)
--   workspace scope -> the business Owner and its admins (a key they connected)

create table if not exists public.ai_key_alerts (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('platform', 'workspace')),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  provider text not null,
  reason text not null check (reason in ('no_credit', 'invalid_key', 'forbidden')),
  status text not null default 'open' check (status in ('open', 'resolved')),
  occurrences integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_notified_at timestamptz,
  resolved_at timestamptz,
  check ((scope = 'platform') = (workspace_id is null))
);

create unique index if not exists ai_key_alerts_one_per_ai
  on public.ai_key_alerts (scope, coalesce(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid), provider);

alter table public.ai_key_alerts enable row level security;

drop policy if exists ai_key_alerts_platform_admins on public.ai_key_alerts;
create policy ai_key_alerts_platform_admins on public.ai_key_alerts
  for select to authenticated
  using (exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role in ('admin', 'super_admin')));

drop policy if exists ai_key_alerts_workspace_admins on public.ai_key_alerts;
create policy ai_key_alerts_workspace_admins on public.ai_key_alerts
  for select to authenticated
  using (scope = 'workspace' and public.has_workspace_role_for_user(auth.uid(), workspace_id, array['owner', 'admin']));

revoke all on public.ai_key_alerts from anon;
grant select on public.ai_key_alerts to authenticated;

create or replace function public.ai_key_alert_label(_provider text)
returns text language sql immutable as $$
  select case lower(_provider)
    when 'anthropic' then 'Anthropic Claude'
    when 'openai' then 'OpenAI'
    when 'gemini' then 'Google Gemini'
    when 'deepseek' then 'DeepSeek'
    when 'mistral' then 'Mistral'
    when 'groq' then 'Groq'
    when 'xai' then 'xAI Grok'
    when 'kimi' then 'Kimi'
    when 'zai' then 'Z.ai GLM'
    when 'openrouter' then 'OpenRouter'
    when 'cerebras' then 'Cerebras'
    when 'fireworks' then 'Fireworks'
    when 'perplexity' then 'Perplexity'
    when 'replicate' then 'Replicate'
    when 'lovable' then 'Lovable AI'
    else _provider end
$$;

create or replace function public.ai_key_alert_report(_scope text, _workspace_id uuid, _provider text, _reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.ai_key_alerts;
  should_notify boolean;
  label text := public.ai_key_alert_label(_provider);
  problem text;
  title text;
  msg text;
  ws_name text;
  recipient record;
begin
  if _scope not in ('platform', 'workspace') or _reason not in ('no_credit', 'invalid_key', 'forbidden') then
    raise exception 'invalid alert';
  end if;
  if _scope = 'platform' then _workspace_id := null; end if;
  if _scope = 'workspace' and _workspace_id is null then raise exception 'workspace required'; end if;

  select * into a from public.ai_key_alerts
   where scope = _scope and coalesce(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(_workspace_id, '00000000-0000-0000-0000-000000000000'::uuid)
     and provider = lower(_provider)
   for update;

  if not found then
    insert into public.ai_key_alerts (scope, workspace_id, provider, reason)
    values (_scope, _workspace_id, lower(_provider), _reason)
    returning * into a;
    should_notify := true;
  else
    -- Not on a change of reason: an AI with several keys can fail one way on
    -- one key and another way on the next, which would notify on every call.
    should_notify := a.status = 'resolved'
      or a.last_notified_at is null or a.last_notified_at < now() - interval '24 hours';
    update public.ai_key_alerts
       set reason = _reason, status = 'open', resolved_at = null,
           last_seen_at = now(), occurrences = case when a.status = 'resolved' then 1 else a.occurrences + 1 end
     where id = a.id;
  end if;

  if not should_notify then return; end if;
  update public.ai_key_alerts set last_notified_at = now() where id = a.id;

  problem := case _reason
    when 'no_credit' then 'ka mbaruar kreditet ose pagesa'
    when 'invalid_key' then 'çelësi API nuk pranohet më (i pavlefshëm ose i fshirë)'
    else 'çelësi API nuk ka leje për këtë përdorim' end;

  if _scope = 'platform' then
    title := 'AI ' || label || ': ' || case _reason when 'no_credit' then 'kreditet mbaruan' else 'çelësi nuk punon' end;
    msg := label || ' ' || problem || '. LEAH dhe Pulse AI po kalojnë vetë te AI-të e tjera, që puna të mos ndërpritet. '
        || case _reason when 'no_credit' then 'Mbusheni llogarinë te ' || label || ' që të përdoret përsëri.'
           else 'Vendosni një çelës të ri te sekretet e platformës.' end;
    for recipient in
      select distinct on (r.user_id) r.user_id,
             coalesce(
               (select w.id from public.workspaces w where w.owner_id = r.user_id order by w.created_at limit 1),
               (select m.workspace_id from public.workspace_members m where m.user_id = r.user_id order by m.created_at limit 1)
             ) as ws
        from public.user_roles r
       where r.role in ('admin', 'super_admin')
    loop
      continue when recipient.ws is null;
      insert into public.business_notifications (user_id, workspace_id, notification_type, category, title, message, metadata, action_url)
      values (recipient.user_id, recipient.ws, 'system', 'ai_billing', title, msg,
              jsonb_build_object('alert_id', a.id, 'scope', 'platform', 'provider', lower(_provider), 'reason', _reason),
              null);
    end loop;
  else
    select name into ws_name from public.workspaces where id = _workspace_id;
    title := 'AI-ja juaj ' || label || ': ' || case _reason when 'no_credit' then 'kreditet mbaruan' else 'çelësi nuk punon' end;
    msg := 'AI-ja ' || label || ' që keni lidhur me LEAH' || coalesce(' për ' || ws_name, '') || ' ' || problem || '. '
        || 'LEAH vazhdon punën me një AI tjetër kur ka një të tillë. '
        || case _reason when 'no_credit' then 'Mbusheni llogarinë te ' || label || ', ose lidhni një AI tjetër që e keni paguar.'
           else 'Vendosni një çelës të ri, ose lidhni një AI tjetër që e keni paguar.' end;
    for recipient in
      select w.owner_id as user_id from public.workspaces w where w.id = _workspace_id and w.owner_id is not null
      union
      select m.user_id from public.workspace_members m where m.workspace_id = _workspace_id and m.role in ('owner', 'admin')
    loop
      insert into public.business_notifications (user_id, workspace_id, notification_type, category, title, message, metadata, action_url)
      values (recipient.user_id, _workspace_id, 'system', 'ai_billing', title, msg,
              jsonb_build_object('alert_id', a.id, 'scope', 'workspace', 'provider', lower(_provider), 'reason', _reason),
              '/leah/providers');
    end loop;
  end if;
end;
$$;

create or replace function public.ai_key_alert_resolve(_scope text, _workspace_id uuid, _provider text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.ai_key_alerts
     set status = 'resolved', resolved_at = now()
   where status = 'open' and scope = _scope and provider = lower(_provider)
     and coalesce(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid)
       = coalesce(case when _scope = 'platform' then null else _workspace_id end, '00000000-0000-0000-0000-000000000000'::uuid);
$$;

revoke all on function public.ai_key_alert_report(text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.ai_key_alert_resolve(text, uuid, text) from public, anon, authenticated;
grant execute on function public.ai_key_alert_report(text, uuid, text, text) to service_role;
grant execute on function public.ai_key_alert_resolve(text, uuid, text) to service_role;

-- The ai-router (Pulse AI's own keys) records every attempt; watch it too.
create or replace function public.ai_provider_attempts_key_alert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  k text := upper(coalesce(new.provider_key, ''));
  p text;
  reason text;
begin
  p := case
    when k like 'GROQ%' then 'groq'
    when k like 'CLAUDE%' or k like 'ANTHROPIC%' then 'anthropic'
    when k like 'GPT%' or k like 'OPENAI%' then 'openai'
    when k like 'GEMINI%' then 'gemini'
    when k like 'DEEPSEEK%' then 'deepseek'
    when k like 'MISTRAL%' then 'mistral'
    when k like 'GROK%' or k like 'XAI%' then 'xai'
    when k like 'PERPLEXITY%' then 'perplexity'
    when k like 'KIMI%' then 'kimi'
    when k like 'ZAI%' or k like 'GLM%' then 'zai'
    when k like 'LOVABLE%' then 'lovable'
    when k like 'REPLICATE%' then 'replicate'
    else null end;
  if p is null then return new; end if;

  if coalesce(new.success, false) then
    perform public.ai_key_alert_resolve('platform', null, p);
    return new;
  end if;

  reason := case
    when new.failure_category = 'PROVIDER_QUOTA_EXHAUSTED' or new.error_code = '402' then 'no_credit'
    when new.error_code = '401' then 'invalid_key'
    when new.error_code = '403' then 'forbidden'
    else null end;
  if reason is not null then
    perform public.ai_key_alert_report('platform', null, p, reason);
  end if;
  return new;
exception when others then
  -- An alert must never block the attempt log.
  raise warning 'ai key alert failed: %', sqlerrm;
  return new;
end;
$$;

drop trigger if exists ai_provider_attempts_key_alert on public.ai_provider_attempts;
create trigger ai_provider_attempts_key_alert
  after insert on public.ai_provider_attempts
  for each row execute function public.ai_provider_attempts_key_alert();
