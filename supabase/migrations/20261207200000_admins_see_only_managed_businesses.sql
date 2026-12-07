-- Only the platform Owner (super_admin) sees every business and every admin.
-- A platform admin sees only the businesses they own, belong to, or have been
-- assigned to manage (workspace_access_assignments, via has_workspace_access).
-- Platform operations granted to admins (pricing, health, queues, payments,
-- partners) are left as they are.

-- Businesses and their members
drop policy if exists "Admins can view all workspaces" on public.workspaces;
create policy "Owner sees all workspaces; admins only managed ones" on public.workspaces
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'super_admin'::app_role)) or (select public.has_workspace_access(id)));

drop policy if exists "Admins can view all members" on public.workspace_members;
create policy "Owner sees all members; admins only managed businesses" on public.workspace_members
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'super_admin'::app_role)) or (select public.has_workspace_access(workspace_id)));

drop policy if exists "Platform admins can view all business profiles" on public.business_profiles;
create policy "Owner and workspace members can view business profiles" on public.business_profiles
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'super_admin'::app_role)) or (select public.has_workspace_access(workspace_id)));

drop policy if exists "Platform admins and workspace members can view channels" on public.channels;
create policy "Owner and workspace members can view channels" on public.channels
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'super_admin'::app_role)) or (select public.has_workspace_access(workspace_id)));

drop policy if exists "Platform admins and workspace members can view leads" on public.leads;
create policy "Owner and workspace members can view leads" on public.leads
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'super_admin'::app_role)) or (select public.has_workspace_access(workspace_id)));

-- Business account data: Owner only (each user still sees their own rows)
drop policy if exists "Admins can view all subscriptions" on public.subscriptions;
create policy "Owner can view all subscriptions" on public.subscriptions
  for select to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));
drop policy if exists "Admins can update all subscriptions" on public.subscriptions;
create policy "Owner can update all subscriptions" on public.subscriptions
  for update to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));

drop policy if exists "Admins can view all billing history" on public.billing_history;
create policy "Owner can view all billing history" on public.billing_history
  for select to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));

drop policy if exists "Admin view all churn" on public.churn_risk_scores;
create policy "Owner views all churn" on public.churn_risk_scores
  for select to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));

drop policy if exists "Admins can read all submissions" on public.business_scan_submissions;
create policy "Owner can read all submissions" on public.business_scan_submissions
  for select to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));

drop policy if exists "Admins view all tickets" on public.support_tickets;
create policy "Owner views all tickets" on public.support_tickets
  for select to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));
drop policy if exists "Admins update all tickets" on public.support_tickets;
create policy "Owner updates all tickets" on public.support_tickets
  for update to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));

drop policy if exists "Admins can view all wallets" on public.user_wallets;
create policy "Owner can view all wallets" on public.user_wallets
  for select to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));

drop policy if exists "Admins can view all transactions" on public.user_wallet_transactions;
create policy "Owner can view all transactions" on public.user_wallet_transactions
  for select to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));

drop policy if exists "Workers can view own or admin controller view all" on public.business_registrations;
create policy "Workers view own; owner and controllers view all" on public.business_registrations
  for select to authenticated
  using ((created_by_user_id = auth.uid()) or public.has_role(auth.uid(), 'super_admin'::app_role) or public.has_role(auth.uid(), 'controller'::app_role));
drop policy if exists "Admins controllers and creators can update" on public.business_registrations;
create policy "Owner controllers and creators can update" on public.business_registrations
  for update to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role) or public.has_role(auth.uid(), 'controller'::app_role)
         or ((created_by_user_id = auth.uid()) and (review_status = any (array['draft'::text, 'needs_changes'::text]))));

drop policy if exists "admin_manage_acct" on public.accounting_transactions;
create policy "owner_manage_acct" on public.accounting_transactions
  for all to authenticated using (public.has_role(auth.uid(), 'super_admin'::app_role));
drop policy if exists "accountant_admin_read" on public.accounting_transactions;
create policy "accountant_owner_read" on public.accounting_transactions
  for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role) or public.has_role(auth.uid(), 'accountant'::app_role));
