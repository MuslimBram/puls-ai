-- Duplicate referral rule: when the same business arrives again through another
-- referral link (same name, Maps address, owner email or social profile), the
-- referrer who brought it FIRST keeps the commission and the later referrer is told why.

alter table public.business_profiles
  add column if not exists maps_url text,
  add column if not exists contact_email text,
  add column if not exists social_links jsonb not null default '[]'::jsonb;

create table if not exists public.referral_attribution_log (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  original_partner_id uuid not null,
  rejected_partner_id uuid not null,
  matched_workspace_id uuid not null,
  match_reason text not null,
  explanation text not null,
  created_at timestamptz not null default now()
);
alter table public.referral_attribution_log enable row level security;
-- Visible to the partner whose referral was rejected, and to platform staff.
drop policy if exists referral_log_rejected_partner on public.referral_attribution_log;
create policy referral_log_rejected_partner on public.referral_attribution_log for select
  using (exists (select 1 from public.partner_accounts p where p.id = rejected_partner_id and p.user_id = auth.uid())
      or exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role in ('admin','super_admin')));

create or replace function public._norm_key(t text) returns text language sql immutable as
$$ select nullif(regexp_replace(lower(coalesce(t,'')), '[^a-z0-9]', '', 'g'), '') $$;

create or replace function public.resolve_duplicate_referral(p_workspace uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  me record; other record; reason text; my_email text; their_email text; s text;
begin
  select w.id, w.owner_id, w.referred_by_partner_id, w.created_at, bp.business_name, bp.maps_url, bp.contact_email, bp.social_links
    into me from public.workspaces w left join public.business_profiles bp on bp.workspace_id = w.id
   where w.id = p_workspace;
  if me.id is null or me.referred_by_partner_id is null then return; end if;
  select lower(email) into my_email from auth.users where id = me.owner_id;

  for other in
    select w.id, w.owner_id, w.referred_by_partner_id, bp.business_name, bp.maps_url, bp.contact_email, bp.social_links
      from public.workspaces w left join public.business_profiles bp on bp.workspace_id = w.id
     where w.id <> me.id and w.referred_by_partner_id is not null
       and w.referred_by_partner_id <> me.referred_by_partner_id
       and w.created_at < me.created_at
     order by w.created_at
  loop
    reason := null;
    select lower(email) into their_email from auth.users where id = other.owner_id;
    if public._norm_key(me.business_name) is not null and public._norm_key(me.business_name) = public._norm_key(other.business_name) then
      reason := 'name';
    elsif public._norm_key(me.maps_url) is not null and public._norm_key(me.maps_url) = public._norm_key(other.maps_url) then
      reason := 'maps_address';
    elsif (my_email is not null and my_email = their_email)
       or (public._norm_key(me.contact_email) is not null and public._norm_key(me.contact_email) in (public._norm_key(other.contact_email), public._norm_key(their_email))) then
      reason := 'email';
    else
      for s in select jsonb_array_elements_text(coalesce(me.social_links,'[]'::jsonb)) loop
        if exists (select 1 from jsonb_array_elements_text(coalesce(other.social_links,'[]'::jsonb)) o
                    where public._norm_key(o) = public._norm_key(s)) then
          reason := 'social'; exit;
        end if;
      end loop;
    end if;

    if reason is not null then
      update public.workspaces set referred_by_partner_id = other.referred_by_partner_id where id = me.id;
      insert into public.referral_attribution_log
        (workspace_id, original_partner_id, rejected_partner_id, matched_workspace_id, match_reason, explanation)
      values (me.id, other.referred_by_partner_id, me.referred_by_partner_id, other.id, reason,
        'This business was already brought to Pulse AI earlier by another partner (matching ' ||
        case reason when 'name' then 'business name' when 'maps_address' then 'Maps address'
                    when 'email' then 'email address' else 'social profile' end ||
        '). The commission goes to the partner who referred it first.');
      return;
    end if;
  end loop;
end $$;

create or replace function public.trg_resolve_duplicate_referral() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.resolve_duplicate_referral(coalesce(new.workspace_id, new.id));
  return new;
end $$;

drop trigger if exists resolve_dup_referral_on_profile on public.business_profiles;
create trigger resolve_dup_referral_on_profile after insert or update on public.business_profiles
  for each row execute function public.trg_resolve_duplicate_referral();
