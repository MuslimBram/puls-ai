-- Admins now see only the businesses they manage, so the Owner must be able to
-- assign a business to an admin. Only the Owner (super_admin) gives out
-- businesses; an admin may manage assignments only inside a business they
-- already manage, and never for a platform Owner/Admin (no self-escalation).

create or replace function public.prevent_platform_role_workspace_assignment()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  -- The Owner already sees everything and needs no assignment.
  if exists (select 1 from public.user_roles ur where ur.user_id = new.user_id and ur.role = 'super_admin') then
    raise exception 'Platform Owner does not need a workspace access assignment';
  end if;
  -- Only the Owner may give a business to a platform admin.
  if exists (select 1 from public.user_roles ur where ur.user_id = new.user_id and ur.role = 'admin')
     and auth.uid() is not null
     and not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only the platform Owner can assign a business to an admin';
  end if;
  if new.access_role = 'freelancer' and not exists (
    select 1 from public.user_roles ur where ur.user_id = new.user_id and ur.role = 'freelancer'
  ) then
    raise exception 'User must hold the freelancer role before freelancer workspace access can be assigned';
  end if;
  return new;
end;
$function$;

drop policy if exists "platform operators manage workspace assignments" on public.workspace_access_assignments;

create policy "owner manages all workspace assignments" on public.workspace_access_assignments
  for all to authenticated
  using ((select public.has_role((select auth.uid()), 'super_admin'::app_role)))
  with check ((select public.has_role((select auth.uid()), 'super_admin'::app_role)));

create policy "admins manage assignments of businesses they manage" on public.workspace_access_assignments
  for all to authenticated
  using ((select public.has_role((select auth.uid()), 'admin'::app_role)) and (select public.has_workspace_access(workspace_id)))
  with check ((select public.has_role((select auth.uid()), 'admin'::app_role)) and (select public.has_workspace_access(workspace_id)));
