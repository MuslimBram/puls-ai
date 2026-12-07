-- AI Scanner: skanim periodik për çdo workspace me paketë të vlefshme.
--
-- Çfarë shton:
--   1. ai_scanner_plan_settings  – sa shpesh skanohet dhe sa burime/sugjerime lejohen sipas planit.
--   2. ai_scanner_runs           – një rresht për çdo kalim të skanerit (çfarë u skanua, çfarë u gjet).
--   3. ai_scanner_due_workspaces – workspace-et që i ka radha (paketë e vlefshme + kadencë e kaluar).
--   4. pg_cron 'ai-scanner-hourly' – thërret generate-ai-suggestions {action:scanner_tick} çdo orë me CRON_SECRET.
--      (Jo funksion i veçantë: projekti ka arritur kufirin e numrit të edge functions.)
--
-- Rregull: skaneri përdor vetëm përmbajtje reale të skanuar (faqe, mesazhe, konkurrentë).
-- Asgjë nuk shpiket; kur s'ka të dhëna, rezultati mbetet bosh.

-- ── 1. Cilësimet sipas planit ──────────────────────────────────────────────────
create table if not exists public.ai_scanner_plan_settings (
  plan_key text primary key,
  enabled boolean not null default true,
  -- sa orë duhet të kalojnë midis dy skanimeve të të njëjtit workspace
  cadence_hours integer not null check (cadence_hours >= 1),
  -- sa burime faqesh / konkurrentë skanohen në një kalim
  max_sources_per_run integer not null default 3 check (max_sources_per_run >= 0),
  max_competitors_per_run integer not null default 2 check (max_competitors_per_run >= 0),
  -- sa postime të sugjeruara krijohen në një kalim
  post_suggestions_per_run integer not null default 3 check (post_suggestions_per_run between 0 and 10),
  updated_at timestamptz not null default now()
);

comment on table public.ai_scanner_plan_settings is
  'Kadenca dhe kufijtë e AI Scanner sipas planit. Vlerat fillestare janë propozim; pronari i ndryshon nga paneli/SQL.';

insert into public.ai_scanner_plan_settings
  (plan_key, enabled, cadence_hours, max_sources_per_run, max_competitors_per_run, post_suggestions_per_run)
values
  ('standard',     true, 168, 1, 1, 3),  -- një herë në javë
  ('professional', true,  72, 3, 2, 3),  -- çdo 3 ditë
  ('advanced',     true,  24, 5, 3, 5),  -- çdo ditë
  ('enterprise',   true,  24, 10, 5, 5)  -- çdo ditë, më shumë burime
on conflict (plan_key) do nothing;

alter table public.ai_scanner_plan_settings enable row level security;

drop policy if exists ai_scanner_plan_settings_read on public.ai_scanner_plan_settings;
create policy ai_scanner_plan_settings_read on public.ai_scanner_plan_settings
  for select to authenticated using (true);
-- Shkrimi vetëm nga service_role (nuk ka policy për insert/update/delete).

-- ── 2. Kalimet e skanerit ──────────────────────────────────────────────────────
create table if not exists public.ai_scanner_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null,              -- pronari i workspace-it (sugjerimet shkruhen në emër të tij)
  plan_key text not null,
  trigger text not null default 'cron' check (trigger in ('cron', 'manual')),
  status text not null default 'running' check (status in ('running', 'completed', 'partial', 'failed', 'skipped')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  sources_scanned integer not null default 0,
  competitors_scanned integer not null default 0,
  messages_analyzed integer not null default 0,
  suggestions_created integer not null default 0,
  -- { offers:[], audience_demand:[], competitor_moves:[], channels:[], notes:[] }
  findings jsonb not null default '{}'::jsonb,
  errors jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_scanner_runs_ws_started_idx
  on public.ai_scanner_runs (workspace_id, started_at desc);

-- Një kalim njëkohësisht për workspace.
create unique index if not exists ai_scanner_runs_one_running_per_ws
  on public.ai_scanner_runs (workspace_id) where status = 'running';

alter table public.ai_scanner_runs enable row level security;

drop policy if exists ai_scanner_runs_select_ws on public.ai_scanner_runs;
create policy ai_scanner_runs_select_ws on public.ai_scanner_runs
  for select to authenticated using (public.has_workspace_access(workspace_id));
-- Shkrimi vetëm nga service_role.

-- ── 3. Kush e ka radhën ───────────────────────────────────────────────────────
-- Paketë e vlefshme = abonimi i pronarit të workspace-it:
--   • ekziston;
--   • nuk është 'canceled' / 'unpaid';
--   • 'past_due' vetëm brenda periudhës së faljes;
--   • prova (trial) nuk ka skaduar;
--   • paketa (package_end_at) nuk ka skaduar.
-- Planet e vjetra (free/basic/pro) normalizohen si te effective_plan_for_user.
create or replace function public.ai_scanner_due_workspaces(_limit integer default 5)
returns table (
  workspace_id uuid,
  owner_id uuid,
  plan_key text,
  cadence_hours integer,
  max_sources_per_run integer,
  max_competitors_per_run integer,
  post_suggestions_per_run integer,
  last_run_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with sub as (
    select distinct on (s.user_id)
      s.user_id,
      case coalesce(s.plan, 'standard')
        when 'free' then 'standard'
        when 'basic' then 'standard'
        when 'pro' then 'professional'
        else coalesce(s.plan, 'standard')
      end as plan_key,
      coalesce(s.subscription_status, 'active') as status,
      s.payment_status,
      s.trial_end,
      s.grace_period_end,
      s.package_end_at
    from public.subscriptions s
    order by s.user_id, s.updated_at desc nulls last
  ),
  eligible as (
    select w.id as workspace_id, w.owner_id, sub.plan_key
    from public.workspaces w
    join sub on sub.user_id = w.owner_id
    where coalesce(w.is_demo, false) = false
      and sub.status not in ('canceled', 'unpaid')
      and (sub.status <> 'past_due' or (sub.grace_period_end is not null and sub.grace_period_end > now()))
      and not (sub.status = 'trialing' and sub.trial_end is not null and sub.trial_end < now())
      and not (sub.payment_status = 'trial' and sub.trial_end is not null and sub.trial_end < now())
      and (sub.package_end_at is null or sub.package_end_at > now())
  ),
  last_run as (
    select r.workspace_id, max(r.started_at) as last_run_at
    from public.ai_scanner_runs r
    where r.status in ('completed', 'partial', 'skipped', 'failed')
    group by r.workspace_id
  )
  select e.workspace_id, e.owner_id, e.plan_key,
         ps.cadence_hours, ps.max_sources_per_run, ps.max_competitors_per_run, ps.post_suggestions_per_run,
         lr.last_run_at
  from eligible e
  join public.ai_scanner_plan_settings ps on ps.plan_key = e.plan_key and ps.enabled
  left join last_run lr on lr.workspace_id = e.workspace_id
  where (lr.last_run_at is null or lr.last_run_at < now() - make_interval(hours => ps.cadence_hours))
    and not exists (
      select 1 from public.ai_scanner_runs r
      where r.workspace_id = e.workspace_id and r.status = 'running'
        and r.started_at > now() - interval '2 hours'
    )
  order by lr.last_run_at nulls first
  limit greatest(1, least(_limit, 50));
$$;

revoke all on function public.ai_scanner_due_workspaces(integer) from public, anon, authenticated;
grant execute on function public.ai_scanner_due_workspaces(integer) to service_role;

-- Kalime që mbetën 'running' (p.sh. funksioni u ndal) shënohen 'failed' që të mos bllokojnë.
create or replace function public.ai_scanner_release_stale_runs()
returns integer
language sql
security definer
set search_path = public
as $$
  with upd as (
    update public.ai_scanner_runs
       set status = 'failed',
           completed_at = now(),
           errors = errors || jsonb_build_array(jsonb_build_object('stage', 'watchdog', 'message', 'run exceeded 2h'))
     where status = 'running' and started_at < now() - interval '2 hours'
    returning 1
  )
  select count(*)::integer from upd;
$$;

revoke all on function public.ai_scanner_release_stale_runs() from public, anon, authenticated;
grant execute on function public.ai_scanner_release_stale_runs() to service_role;

-- ── 4. pg_cron ────────────────────────────────────────────────────────────────
-- Çdo orë në minutën 17 (larg punëve të tjera në :00). Punëtori merr vetëm
-- workspace-et që e kanë radhën, ndaj thirrja orare nuk do të thotë skanim orar.
select cron.unschedule('ai-scanner-hourly')
  where exists (select 1 from cron.job where jobname = 'ai-scanner-hourly');

select cron.schedule(
  'ai-scanner-hourly',
  '17 * * * *',
  $cron$
  SELECT net.http_post(
    url     := 'https://wlvlgghqwwhhqaqqopml.supabase.co/functions/v1/generate-ai-suggestions',
    body    := '{"source":"pg_cron","action":"scanner_tick"}'::jsonb,
    params  := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',get_cron_secret()),
    timeout_milliseconds := 150000
  )
  $cron$
);
