-- Private Studio drafts, separated from public snapshots and other workspaces.
create table public.leah_studio_projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  kind text not null check (kind in ('website','webapp','app','video','photo','model')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  current jsonb not null default '{}'::jsonb check (
    jsonb_typeof(current) = 'object' and octet_length(current::text) <= 262144
  ),
  previous jsonb not null default '[]'::jsonb check (
    case when jsonb_typeof(previous) = 'array' then jsonb_array_length(previous) <= 8 else false end
    and octet_length(previous::text) <= 2125824
  ),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index leah_studio_projects_private_recent
  on public.leah_studio_projects (workspace_id, user_id, updated_at desc);

alter table public.leah_studio_projects enable row level security;
revoke all on public.leah_studio_projects from public, anon, authenticated;
grant select, delete on public.leah_studio_projects to authenticated;
grant insert (workspace_id, kind, title, current) on public.leah_studio_projects to authenticated;
grant update (title, current, previous, version, updated_at) on public.leah_studio_projects to authenticated;
grant all on public.leah_studio_projects to service_role;

create policy leah_studio_read_own on public.leah_studio_projects for select to authenticated
  using ((select auth.uid()) = user_id and public.has_workspace_access(workspace_id));
create policy leah_studio_create_own on public.leah_studio_projects for insert to authenticated
  with check ((select auth.uid()) = user_id and public.has_workspace_access(workspace_id));
create policy leah_studio_update_own on public.leah_studio_projects for update to authenticated
  using ((select auth.uid()) = user_id and public.has_workspace_access(workspace_id))
  with check ((select auth.uid()) = user_id and public.has_workspace_access(workspace_id));
create policy leah_studio_delete_own on public.leah_studio_projects for delete to authenticated
  using ((select auth.uid()) = user_id and public.has_workspace_access(workspace_id));
