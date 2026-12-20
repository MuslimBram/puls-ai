-- Hook Studio: free hook / script generator. Each user sees only their own history.
-- Rows are written only by the hook-studio-generate edge function (service role),
-- so a client can never store arbitrary output under its name.
create table public.hook_studio_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('hooks','calendar','competitor')),
  language text not null default 'en' check (language in ('en','sq')),
  input jsonb not null default '{}'::jsonb check (
    jsonb_typeof(input) = 'object' and octet_length(input::text) <= 16384
  ),
  output jsonb not null default '{}'::jsonb check (
    jsonb_typeof(output) = 'object' and octet_length(output::text) <= 262144
  ),
  created_at timestamptz not null default now()
);

create index hook_studio_generations_user_recent
  on public.hook_studio_generations (user_id, created_at desc);

alter table public.hook_studio_generations enable row level security;
revoke all on public.hook_studio_generations from public, anon, authenticated;
grant select, delete on public.hook_studio_generations to authenticated;
grant all on public.hook_studio_generations to service_role;

create policy hook_studio_read_own on public.hook_studio_generations for select to authenticated
  using ((select auth.uid()) = user_id);
create policy hook_studio_delete_own on public.hook_studio_generations for delete to authenticated
  using ((select auth.uid()) = user_id);
