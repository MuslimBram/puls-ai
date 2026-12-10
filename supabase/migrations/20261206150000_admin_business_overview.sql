-- Businesses the caller manages: the whole platform for a super_admin; otherwise the workspaces
-- the caller owns, belongs to, or has an active access assignment for. One row each, with details.
create or replace function public.admin_business_overview()
returns table(workspace_id uuid, name text, business_name text, industry text, created_at timestamptz,
              my_role text, member_count bigint, lead_count bigint, thread_count bigint, owner_email text)
language sql stable security definer set search_path = public as $$
  with me as (select auth.uid() as uid),
  scope as (
    select w.id, w.name, w.owner_id, w.created_at,
      case when w.owner_id = (select uid from me) then 'owner'
           when exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id = (select uid from me)) then 'member'
           when exists (select 1 from public.workspace_access_assignments a where a.workspace_id = w.id and a.user_id = (select uid from me)
                          and a.is_active and (a.expires_at is null or a.expires_at > now())) then 'assigned'
           when public.has_role((select uid from me), 'super_admin') then 'platform'
      end as my_role
    from public.workspaces w
  )
  select s.id, s.name, bp.business_name, bp.industry, s.created_at, s.my_role,
    (select count(*) from public.workspace_members m where m.workspace_id = s.id),
    (select count(*) from public.leads l where l.workspace_id = s.id),
    (select count(*) from public.conversation_threads t where t.workspace_id = s.id),
    case when public.has_role((select uid from me), 'super_admin') then (select lower(u.email) from auth.users u where u.id = s.owner_id) end
  from scope s
  left join lateral (select b.business_name, b.industry from public.business_profiles b where b.workspace_id = s.id order by b.created_at limit 1) bp on true
  where s.my_role is not null
  order by s.created_at desc;
$$;
revoke all on function public.admin_business_overview() from public, anon;
grant execute on function public.admin_business_overview() to authenticated;
