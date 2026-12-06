-- White-Label dashboard: one call returns licence, limits, usage and the isolated list of client businesses.
create or replace function public.white_label_overview()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  lic record;
  pa record;
  clients jsonb;
  n_clients int;
  n_members bigint;
begin
  if uid is null then return null; end if;

  select * into lic from public.white_label_licenses
   where licensee_user_id = uid and status in ('active','suspended','expired','revoked')
   order by (status='active') desc, created_at desc limit 1;

  select id, partner_name, status, commission_rate into pa from public.partner_accounts where user_id = uid;

  if lic.id is null and pa.id is null
     and not public.has_role(uid,'white_label') and not public.has_role(uid,'admin') and not public.has_role(uid,'super_admin') then
    return null;
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb), count(*), coalesce(sum(x.member_count),0)
    into clients, n_clients, n_members
  from (
    select o.workspace_id, o.name, o.business_name, o.industry, o.created_at, o.my_role,
           o.member_count, o.lead_count, o.thread_count,
           rc.assigned_plan, rc.is_active, rc.monthly_override_price,
           (wb.id is not null) as has_branding
    from public.admin_business_overview() o
    left join public.reseller_clients rc on rc.workspace_id = o.workspace_id and rc.partner_id = pa.id
    left join public.workspace_branding wb on wb.workspace_id = o.workspace_id
    where o.my_role in ('owner','assigned','member')
  ) x;

  return jsonb_build_object(
    'license', case when lic.id is null then null else jsonb_build_object(
      'status', lic.status, 'brand', lic.custom_brand_name, 'legal_name', lic.legal_business_name,
      'domains', to_jsonb(lic.custom_domains), 'expires', lic.expiration_date,
      'max_workspaces', lic.max_workspaces, 'max_users', lic.max_users,
      'white_label_ui', lic.white_label_ui, 'reseller_permitted', lic.reseller_permitted) end,
    'partner', case when pa.id is null then null else jsonb_build_object(
      'id', pa.id, 'name', pa.partner_name, 'status', pa.status, 'commission_rate', pa.commission_rate) end,
    'usage', jsonb_build_object('clients', n_clients, 'members', n_members),
    'clients', clients
  );
end $$;
revoke all on function public.white_label_overview() from public, anon;
grant execute on function public.white_label_overview() to authenticated;

-- Isolation: a partner can only attach a workspace it owns to its client list, and not beyond the licence limit.
create or replace function public.reseller_clients_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare pu uuid; wo uuid; lim int; cur int;
begin
  select user_id into pu from public.partner_accounts where id = new.partner_id;
  select owner_id into wo from public.workspaces where id = new.workspace_id;
  if pu is null or wo is null or pu <> wo then
    raise exception 'A client business must belong to the partner account' using errcode = '42501';
  end if;
  select max_workspaces into lim from public.white_label_licenses
   where licensee_user_id = pu and status = 'active' and (expiration_date is null or expiration_date > now())
   order by created_at desc limit 1;
  if lim is not null and lim >= 0 then
    select count(*) into cur from public.reseller_clients where partner_id = new.partner_id;
    if cur >= lim then
      raise exception 'White-Label licence limit reached (% clients)', lim using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists reseller_clients_guard_ins on public.reseller_clients;
create trigger reseller_clients_guard_ins before insert on public.reseller_clients
  for each row execute function public.reseller_clients_guard();
