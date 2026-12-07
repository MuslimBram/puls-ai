-- LEAH chat uses the workspace's approved MCP connectors.
-- 1) Connector credentials (API key / OAuth access token) live in Vault, bound
--    to one connector through leah_secret_registry; the table only keeps a hint.
-- 2) Write/delete tool calls wait for the user's confirmation.
-- 3) Every tool call is audited.

alter table public.leah_workspace_connectors
  add column if not exists secret_id uuid,
  add column if not exists credential_hint text check (credential_hint is null or char_length(credential_hint) <= 16),
  add column if not exists credential_updated_at timestamptz,
  add column if not exists last_checked_at timestamptz,
  add column if not exists last_check_status text check (last_check_status is null or last_check_status in ('ok', 'failed')),
  add column if not exists last_check_error text check (last_check_error is null or char_length(last_check_error) <= 120),
  add column if not exists tool_count integer check (tool_count is null or tool_count >= 0);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'leah_workspace_connectors_secret_fk') then
    alter table public.leah_workspace_connectors
      add constraint leah_workspace_connectors_secret_fk
      foreign key (secret_id, workspace_id) references public.leah_secret_registry(id, workspace_id)
      on delete set null (secret_id);
  end if;
end $$;

-- Signed-in users may only write the columns the Plugins page needs. The
-- credential reference, URL and check results are set by the server only, so
-- nobody can point an approved connector at another secret or another address.
revoke insert, update on public.leah_workspace_connectors from authenticated;
grant insert (workspace_id, created_by, kind, name, description, url, auth_type, archive_path, status)
  on public.leah_workspace_connectors to authenticated;
grant update (status, updated_at) on public.leah_workspace_connectors to authenticated;

-- Save or replace a connector credential (service role only; called by the
-- leah-connectors edge function after checking the LEAH session).
create or replace function public.leah_save_connector_credential(
  _workspace_id uuid,
  _user_id uuid,
  _connector_id uuid,
  _secret_value text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _connector public.leah_workspace_connectors%rowtype;
  _existing public.leah_secret_registry%rowtype;
  _alias text := 'mcp-' || replace(_connector_id::text, '-', '');
  _result jsonb;
begin
  if not public.has_workspace_role_for_user(_user_id, _workspace_id, array['owner','admin']::text[]) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if _secret_value is null or length(_secret_value) not between 8 and 8000 then
    raise exception 'Invalid connector credential';
  end if;
  select c.* into _connector from public.leah_workspace_connectors c
  where c.id = _connector_id and c.workspace_id = _workspace_id and c.kind = 'mcp_server'
  for update;
  if not found then raise exception 'Connector not found'; end if;
  if _connector.auth_type = 'none' then raise exception 'Connector does not use a credential'; end if;

  select s.* into _existing from public.leah_secret_registry s
  where s.workspace_id = _workspace_id and s.alias = _alias and s.status = 'active'
  for update;
  if _existing.id is not null then
    _result := public.leah_vault_rotate(_workspace_id, _user_id, _existing.id, _secret_value);
  else
    _result := public.leah_vault_create(_workspace_id, _user_id, _alias, 'mcp_connector', _secret_value);
  end if;

  update public.leah_workspace_connectors
  set secret_id = (_result->>'id')::uuid,
      credential_hint = _result->>'hint',
      credential_updated_at = now(),
      updated_at = now()
  where id = _connector_id;

  return jsonb_build_object('hint', _result->>'hint', 'version', (_result->>'version')::integer);
end;
$$;

create or replace function public.leah_remove_connector_credential(
  _workspace_id uuid,
  _user_id uuid,
  _connector_id uuid
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare _connector public.leah_workspace_connectors%rowtype;
begin
  if not public.has_workspace_role_for_user(_user_id, _workspace_id, array['owner','admin']::text[]) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select c.* into _connector from public.leah_workspace_connectors c
  where c.id = _connector_id and c.workspace_id = _workspace_id
  for update;
  if not found then return false; end if;
  if _connector.secret_id is not null then
    perform public.leah_vault_revoke(_workspace_id, _user_id, _connector.secret_id);
  end if;
  update public.leah_workspace_connectors
  set secret_id = null, credential_hint = null, credential_updated_at = now(), updated_at = now()
  where id = _connector_id;
  return true;
end;
$$;

-- Deleting a connector also destroys its Vault secret.
create or replace function public.leah_connector_drop_secret()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare _vault_name text; _ref uuid;
begin
  if old.secret_id is null then return old; end if;
  select s.vault_ref_id into _ref from public.leah_secret_registry s
  where s.id = old.secret_id and s.workspace_id = old.workspace_id;
  if _ref is not null then
    select r.vault_secret_name into _vault_name from public.vault_secret_refs r where r.id = _ref;
    if _vault_name is not null then delete from vault.secrets where name = _vault_name; end if;
    delete from public.vault_secret_refs where id = _ref;
  end if;
  update public.leah_secret_registry set status = 'revoked', revoked_at = now()
  where id = old.secret_id and status = 'active';
  insert into public.leah_secret_access_log(workspace_id, secret_id, actor_id, action, metadata)
  values (old.workspace_id, old.secret_id, coalesce((select auth.uid()), old.created_by), 'revoke',
          jsonb_build_object('reason', 'connector_deleted', 'connector_id', old.id));
  return old;
end;
$$;

drop trigger if exists leah_connector_drop_secret on public.leah_workspace_connectors;
create trigger leah_connector_drop_secret
  after delete on public.leah_workspace_connectors
  for each row execute function public.leah_connector_drop_secret();

revoke all on function public.leah_save_connector_credential(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.leah_remove_connector_credential(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.leah_connector_drop_secret() from public, anon, authenticated;
grant execute on function public.leah_save_connector_credential(uuid, uuid, uuid, text) to service_role;
grant execute on function public.leah_remove_connector_credential(uuid, uuid, uuid) to service_role;

-- A write/delete tool call proposed by the model, waiting for the user.
create table if not exists public.leah_tool_confirmations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid references public.leah_work_threads(id) on delete cascade,
  connector_id uuid references public.leah_workspace_connectors(id) on delete cascade,
  tool_name text not null check (char_length(tool_name) between 1 and 128),
  arguments jsonb not null default '{}'::jsonb,
  provider text not null check (provider in ('anthropic', 'openai')),
  model text not null check (char_length(model) between 1 and 200),
  key_source text not null check (key_source in ('byok', 'platform')),
  user_message text not null,
  resume_state jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'expired')),
  expires_at timestamptz not null default now() + interval '15 minutes',
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (pg_column_size(resume_state) <= 1048576)
);
create index if not exists leah_tool_confirmations_ws on public.leah_tool_confirmations (workspace_id, created_at desc);
alter table public.leah_tool_confirmations enable row level security;
alter table public.leah_tool_confirmations force row level security;
revoke all on public.leah_tool_confirmations from public, anon, authenticated;
grant all on public.leah_tool_confirmations to service_role;

-- Audit of every connector tool call made from LEAH chat.
create table if not exists public.leah_connector_tool_calls (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null,
  thread_id uuid,
  connector_id uuid references public.leah_workspace_connectors(id) on delete set null,
  connector_name text not null,
  confirmation_id uuid references public.leah_tool_confirmations(id) on delete set null,
  tool_name text not null check (char_length(tool_name) between 1 and 128),
  access text not null check (access in ('read', 'write')),
  status text not null check (status in ('started', 'awaiting_confirmation', 'succeeded', 'failed', 'rejected', 'expired')),
  arguments jsonb not null default '{}'::jsonb,
  result_excerpt text check (result_excerpt is null or char_length(result_excerpt) <= 2000),
  error_code text check (error_code is null or char_length(error_code) <= 120),
  duration_ms integer,
  provider text not null,
  model text not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists leah_connector_tool_calls_ws on public.leah_connector_tool_calls (workspace_id, created_at desc);
create index if not exists leah_connector_tool_calls_confirmation on public.leah_connector_tool_calls (confirmation_id);
alter table public.leah_connector_tool_calls enable row level security;
alter table public.leah_connector_tool_calls force row level security;
revoke all on public.leah_connector_tool_calls from public, anon, authenticated;
grant all on public.leah_connector_tool_calls to service_role;
grant select on public.leah_connector_tool_calls to authenticated;
drop policy if exists "LEAH tool calls readable by workspace admins" on public.leah_connector_tool_calls;
create policy "LEAH tool calls readable by workspace admins" on public.leah_connector_tool_calls
  for select to authenticated
  using (public.has_workspace_role(workspace_id, array['owner','admin']) or public.has_role((select auth.uid()), 'super_admin'::app_role));
