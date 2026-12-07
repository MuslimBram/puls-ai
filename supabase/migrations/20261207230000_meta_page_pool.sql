-- Every Facebook Page the Owners (super_admin) load from their Facebook logins.
-- Pages from several accounts land here first; an Owner then gives each
-- business its own Page, which becomes that business's Facebook channel.
-- Holds encrypted Page tokens: RLS on with no policies, so only the service
-- role (edge function instagram-oauth-callback) reads it.
create table if not exists public.meta_page_pool (
  page_id text primary key,
  page_name text,
  page_category text,
  facebook_user_id text,
  facebook_user_name text,
  instagram jsonb,
  token_encrypted text not null,
  added_by uuid references auth.users(id) on delete set null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  business_id uuid references public.business_profiles(id) on delete set null,
  channel_id uuid references public.channels(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.meta_page_pool enable row level security;
revoke all on public.meta_page_pool from anon, authenticated;

notify pgrst, 'reload schema';
