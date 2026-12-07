-- Signed-in users cannot execute has_workspace_role_for_user (service only), so
-- the rename/delete/approve policies failed. Use has_workspace_role, which
-- checks the current user and is executable by authenticated.
drop policy if exists "LEAH threads editable by author or workspace admin" on public.leah_work_threads;
create policy "LEAH threads editable by author or workspace admin" on public.leah_work_threads
  for update to authenticated
  using (public.has_workspace_access(workspace_id) and (user_id = (select auth.uid()) or public.has_workspace_role(workspace_id, array['owner','admin'])))
  with check (public.has_workspace_access(workspace_id));
drop policy if exists "LEAH threads deletable by author or workspace admin" on public.leah_work_threads;
create policy "LEAH threads deletable by author or workspace admin" on public.leah_work_threads
  for delete to authenticated
  using (public.has_workspace_access(workspace_id) and (user_id = (select auth.uid()) or public.has_workspace_role(workspace_id, array['owner','admin'])));

drop policy if exists "LEAH connectors managed by admins" on public.leah_workspace_connectors;
create policy "LEAH connectors managed by admins" on public.leah_workspace_connectors
  for update to authenticated
  using (public.has_workspace_role(workspace_id, array['owner','admin']) or public.has_role((select auth.uid()), 'admin'::app_role) or public.has_role((select auth.uid()), 'super_admin'::app_role))
  with check (public.has_workspace_access(workspace_id));
drop policy if exists "LEAH connectors deletable by admins or author" on public.leah_workspace_connectors;
create policy "LEAH connectors deletable by admins or author" on public.leah_workspace_connectors
  for delete to authenticated
  using (created_by = (select auth.uid()) or public.has_workspace_role(workspace_id, array['owner','admin']) or public.has_role((select auth.uid()), 'super_admin'::app_role));
