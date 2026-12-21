-- SEO Pulse: raport javor falas nga Google Search Console për çdo përdorues.
-- Lidhja bëhet me llogarinë e shërbimit (service account) të Pulse AI: biznesi e shton
-- email-in e saj si përdorues në Search Console. Pulse vetëm lexon të dhënat.
-- Shkrimet bëhen vetëm nga edge function seo-audit (service role); përdoruesi lexon/fshin të vetat.

create table if not exists public.seo_pulse_sites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  site_url text not null check (char_length(site_url) between 4 and 300),
  permission_level text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id)
);

create table if not exists public.seo_pulse_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  site_url text not null,
  week_start date not null,
  language text not null default 'en' check (language in ('en','sq')),
  report jsonb not null default '{}'::jsonb check (
    jsonb_typeof(report) = 'object' and octet_length(report::text) <= 262144
  ),
  created_at timestamptz not null default now(),
  unique (user_id, site_url, week_start, language)
);

create index if not exists seo_pulse_reports_user_recent
  on public.seo_pulse_reports (user_id, week_start desc);

alter table public.seo_pulse_sites enable row level security;
alter table public.seo_pulse_reports enable row level security;

revoke all on public.seo_pulse_sites from public, anon, authenticated;
revoke all on public.seo_pulse_reports from public, anon, authenticated;
grant select, delete on public.seo_pulse_sites to authenticated;
grant select, delete on public.seo_pulse_reports to authenticated;
grant all on public.seo_pulse_sites to service_role;
grant all on public.seo_pulse_reports to service_role;

create policy seo_pulse_sites_read_own on public.seo_pulse_sites for select to authenticated
  using ((select auth.uid()) = user_id);
create policy seo_pulse_sites_delete_own on public.seo_pulse_sites for delete to authenticated
  using ((select auth.uid()) = user_id);
create policy seo_pulse_reports_read_own on public.seo_pulse_reports for select to authenticated
  using ((select auth.uid()) = user_id);
create policy seo_pulse_reports_delete_own on public.seo_pulse_reports for delete to authenticated
  using ((select auth.uid()) = user_id);
