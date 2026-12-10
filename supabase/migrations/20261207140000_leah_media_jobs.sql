-- LEAH media: images, videos and voice generated from LEAH chat. The files are
-- kept in the workspace's private leah-attachments storage.
create table if not exists public.leah_media_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid references public.leah_work_threads(id) on delete set null,
  kind text not null check (kind in ('image', 'video', 'voice')),
  prompt text not null check (char_length(prompt) between 1 and 4000),
  provider text not null,
  model text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  external_id text,
  output_path text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists leah_media_jobs_ws_created on public.leah_media_jobs (workspace_id, created_at desc);
create index if not exists leah_media_jobs_thread on public.leah_media_jobs (thread_id, created_at);
create index if not exists leah_media_jobs_user_day on public.leah_media_jobs (user_id, kind, created_at);

alter table public.leah_media_jobs enable row level security;
drop policy if exists "LEAH media readable in workspace" on public.leah_media_jobs;
create policy "LEAH media readable in workspace" on public.leah_media_jobs
  for select to authenticated using (public.has_workspace_access(workspace_id));
drop policy if exists "LEAH media deletable by author or workspace admin" on public.leah_media_jobs;
create policy "LEAH media deletable by author or workspace admin" on public.leah_media_jobs
  for delete to authenticated
  using (user_id = (select auth.uid()) or public.has_workspace_role(workspace_id, array['owner','admin']));
grant select, delete on public.leah_media_jobs to authenticated;
-- Writes come only from the leah-media function (service role).

update storage.buckets
set allowed_mime_types = (
  select array_agg(distinct m) from unnest(coalesce(allowed_mime_types, '{}'::text[]) || array['image/webp', 'image/png', 'image/jpeg', 'video/mp4', 'audio/mpeg']) as m
),
file_size_limit = greatest(coalesce(file_size_limit, 0), 104857600)
where id = 'leah-attachments';
