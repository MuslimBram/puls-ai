-- When Meta returns more than one Facebook Page, the user now picks which one
-- to connect. The authorization code is single-use, so the Pages (with their
-- tokens already encrypted) wait here until the choice is made. oauth_states
-- has RLS on and no policies: only the service role can read this.
alter table public.oauth_states
  add column if not exists pending_pages jsonb;

notify pgrst, 'reload schema';
