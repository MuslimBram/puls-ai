-- LEAH work history as conversations (threads) that can be reopened, renamed
-- and deleted, plus a per-workspace registry of custom connectors and plugins.

create table if not exists public.leah_work_threads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists leah_work_threads_ws_updated on public.leah_work_threads (workspace_id, updated_at desc);

alter table public.leah_work_history
  add column if not exists thread_id uuid references public.leah_work_threads(id) on delete cascade;
create index if not exists leah_work_history_thread on public.leah_work_history (thread_id, created_at);

-- Every earlier exchange becomes its own conversation.
do $$
declare r record; t uuid;
begin
  for r in select id, workspace_id, user_id, user_message, created_at from public.leah_work_history where thread_id is null loop
    insert into public.leah_work_threads (workspace_id, user_id, title, created_at, updated_at)
    values (r.workspace_id, r.user_id, left(coalesce(nullif(btrim(r.user_message), ''), 'LEAH'), 80), r.created_at, r.created_at)
    returning id into t;
    update public.leah_work_history set thread_id = t where id = r.id;
  end loop;
end $$;

alter table public.leah_work_threads enable row level security;
drop policy if exists "LEAH threads readable in workspace" on public.leah_work_threads;
create policy "LEAH threads readable in workspace" on public.leah_work_threads
  for select to authenticated using (public.has_workspace_access(workspace_id));
drop policy if exists "LEAH threads insertable by self" on public.leah_work_threads;
create policy "LEAH threads insertable by self" on public.leah_work_threads
  for insert to authenticated with check (user_id = (select auth.uid()) and public.has_workspace_access(workspace_id));
drop policy if exists "LEAH threads editable by author or workspace admin" on public.leah_work_threads;
create policy "LEAH threads editable by author or workspace admin" on public.leah_work_threads
  for update to authenticated
  using (public.has_workspace_access(workspace_id) and (user_id = (select auth.uid()) or public.has_workspace_role_for_user((select auth.uid()), workspace_id, array['owner','admin'])))
  with check (public.has_workspace_access(workspace_id));
drop policy if exists "LEAH threads deletable by author or workspace admin" on public.leah_work_threads;
create policy "LEAH threads deletable by author or workspace admin" on public.leah_work_threads
  for delete to authenticated
  using (public.has_workspace_access(workspace_id) and (user_id = (select auth.uid()) or public.has_workspace_role_for_user((select auth.uid()), workspace_id, array['owner','admin'])));

-- Custom connectors (MCP servers), uploaded plugins and marketplaces.
create table if not exists public.leah_workspace_connectors (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('mcp_server', 'plugin_archive', 'marketplace', 'leah_built')),
  name text not null check (char_length(name) between 1 and 80),
  description text check (char_length(description) <= 300),
  url text check (url is null or (url ~ '^https://' and char_length(url) <= 500)),
  auth_type text not null default 'none' check (auth_type in ('none', 'oauth', 'api_key')),
  archive_path text,
  status text not null default 'pending_review' check (status in ('pending_review', 'active', 'disabled', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'mcp_server' or url is not null),
  check (kind <> 'marketplace' or url is not null),
  check (kind <> 'plugin_archive' or archive_path is not null)
);
create index if not exists leah_workspace_connectors_ws on public.leah_workspace_connectors (workspace_id, created_at desc);

alter table public.leah_workspace_connectors enable row level security;
drop policy if exists "LEAH connectors readable in workspace" on public.leah_workspace_connectors;
create policy "LEAH connectors readable in workspace" on public.leah_workspace_connectors
  for select to authenticated using (public.has_workspace_access(workspace_id));
-- Adding asks for review: anyone with workspace access may add, but only as pending_review.
drop policy if exists "LEAH connectors insertable for review" on public.leah_workspace_connectors;
create policy "LEAH connectors insertable for review" on public.leah_workspace_connectors
  for insert to authenticated
  with check (created_by = (select auth.uid()) and status = 'pending_review' and public.has_workspace_access(workspace_id));
-- Approving, disabling or deleting is for workspace owners/admins and platform admins.
drop policy if exists "LEAH connectors managed by admins" on public.leah_workspace_connectors;
create policy "LEAH connectors managed by admins" on public.leah_workspace_connectors
  for update to authenticated
  using (public.has_workspace_role_for_user((select auth.uid()), workspace_id, array['owner','admin']) or public.has_role((select auth.uid()), 'admin'::app_role) or public.has_role((select auth.uid()), 'super_admin'::app_role))
  with check (public.has_workspace_access(workspace_id));
drop policy if exists "LEAH connectors deletable by admins or author" on public.leah_workspace_connectors;
create policy "LEAH connectors deletable by admins or author" on public.leah_workspace_connectors
  for delete to authenticated
  using (created_by = (select auth.uid()) or public.has_workspace_role_for_user((select auth.uid()), workspace_id, array['owner','admin']) or public.has_role((select auth.uid()), 'super_admin'::app_role));

grant select, insert, update, delete on public.leah_work_threads, public.leah_workspace_connectors to authenticated;
