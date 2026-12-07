-- instagram-oauth-start / -callback carry the business the social channel is
-- connected for (R111-C1), but the column was never added, so every
-- Facebook/Instagram connection failed with PGRST204.
alter table public.oauth_states
  add column if not exists business_id uuid references public.business_profiles(id) on delete set null;

notify pgrst, 'reload schema';
