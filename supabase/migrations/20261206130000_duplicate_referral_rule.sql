-- Duplicate / pre-registered business rule.
-- If a business that arrives through a referral link looks like one that already exists
-- (similar name, same Maps address, email or social profile), the referral is treated as
-- suspected spam: the referral is DETACHED (referred_by_partner_id = null), so neither the
-- commission nor the referrer discount is given, and the case waits for review.
-- An admin releases it only after confirming the business was never registered before.

create extension if not exists pg_trgm;

alter table public.business_profiles
  add column if not exists maps_url text,
  add column if not exists contact_email text,
  add column if not exists social_links jsonb not null default '[]'::jsonb;

create table if not exists public.referral_attribution_log (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  claimed_partner_id uuid not null,
  matched_workspace_id uuid not null,
  match_reason text not null,
  status text not null default 'pending_review' check (status in ('pending_review','confirmed_spam','released')),
  explanation text not null,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.referral_attribution_log enable row level security;
drop policy if exists referral_log_partner_or_staff on public.referral_attribution_log;
create policy referral_log_partner_or_staff on public.referral_attribution_log for select
  using (exists (select 1 from public.partner_accounts p where p.id = claimed_partner_id and p.user_id = auth.uid())
      or exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role in ('admin','super_admin')));

create or replace function public._norm_key(t text) returns text language sql immutable as
$$ select nullif(regexp_replace(lower(coalesce(t,'')), '[^a-z0-9]', '', 'g'), '') $$;

create or replace function public.resolve_duplicate_referral(p_workspace uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  me record; other record; reason text; my_email text; their_email text; s text; claimed uuid;
begin
  select w.id, w.owner_id, w.referred_by_partner_id, w.created_at, bp.business_name, bp.maps_url, bp.contact_email, bp.social_links
    into me from public.workspaces w left join public.business_profiles bp on bp.workspace_id = w.id
   where w.id = p_workspace;
  if me.id is null or me.referred_by_partner_id is null then return; end if;
  claimed := me.referred_by_partner_id;
  select lower(email) into my_email from auth.users where id = me.owner_id;

  -- compare against EVERY earlier business, referred or not
  for other in
    select w.id, w.owner_id, bp.business_name, bp.maps_url, bp.contact_email, bp.social_links
      from public.workspaces w left join public.business_profiles bp on bp.workspace_id = w.id
     where w.id <> me.id and w.created_at < me.created_at
  loop
    reason := null;
    select lower(email) into their_email from auth.users where id = other.owner_id;
    if public._norm_key(me.business_name) is not null and public._norm_key(other.business_name) is not null
       and (public._norm_key(me.business_name) = public._norm_key(other.business_name)
            or similarity(public._norm_key(me.business_name), public._norm_key(other.business_name)) >= 0.7) then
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
      update public.workspaces set referred_by_partner_id = null where id = me.id;
      insert into public.referral_attribution_log (workspace_id, claimed_partner_id, matched_workspace_id, match_reason, explanation)
      values (me.id, claimed, other.id, reason,
        'This business looks like one that was already registered on Pulse AI (matching ' ||
        case reason when 'name' then 'business name' when 'maps_address' then 'Maps address'
                    when 'email' then 'email address' else 'social profile' end ||
        '). The referral is held as suspected spam: no commission or discount is given until an admin confirms the business was never registered before.');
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

-- Admin decision: release (business was never registered before) or confirm spam.
create or replace function public.review_referral_case(p_log uuid, p_release boolean) returns void
language plpgsql security definer set search_path = public as $$
declare lg record;
begin
  if not exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role in ('admin','super_admin')) then
    raise exception 'forbidden';
  end if;
  select * into lg from public.referral_attribution_log where id = p_log and status = 'pending_review';
  if lg.id is null then raise exception 'case not found or already reviewed'; end if;
  if p_release then
    update public.workspaces set referred_by_partner_id = lg.claimed_partner_id where id = lg.workspace_id;
  end if;
  update public.referral_attribution_log
     set status = case when p_release then 'released' else 'confirmed_spam' end, reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_log;
end $$;
revoke all on function public.review_referral_case(uuid, boolean) from public, anon;
grant execute on function public.review_referral_case(uuid, boolean) to authenticated;
