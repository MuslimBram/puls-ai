-- Same owner opening another business is not a duplicate by email.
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
    elsif (other.owner_id <> me.owner_id and my_email is not null and my_email = their_email)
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

