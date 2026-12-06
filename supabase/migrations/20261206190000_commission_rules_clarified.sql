-- Businesses get the term discounts already in the packages (3m 5%, 6m 10%, 12m 20%); no extra referral discount default.
alter table public.partner_accounts alter column referral_discount_percent set default 0;
delete from public.commission_settings where key = 'referral_discount';
update public.commission_settings set note = 'Referral commission: 15% for whoever refers through their own link, first payment of the referred business only' where key='referral';
update public.commission_settings set note = 'Management commission: 20% on every paid invoice for Pulse AI admins and managers who manage the business' where key='management';

create or replace function public.credit_management_commission()
returns trigger language plpgsql security definer set search_path = public as $$
declare cfg record; pid uuid; pct numeric; amt numeric; ref text;
begin
  if new.workspace_id is null or coalesce(new.amount,0) <= 0
     or lower(coalesce(new.status,'')) not in ('completed','paid','succeeded') then return new; end if;
  select percent, first_payment_only into cfg from commission_settings where key = 'management';
  if cfg.percent is null or cfg.percent <= 0 then return new; end if;
  if cfg.first_payment_only and exists (
      select 1 from billing_history b where b.workspace_id = new.workspace_id and b.id <> new.id
        and lower(coalesce(b.status,'')) in ('completed','paid','succeeded')) then return new; end if;
  select pa.id into pid from (
      select a.user_id, a.created_at from workspace_access_assignments a
       where a.workspace_id = new.workspace_id and a.is_active and (a.expires_at is null or a.expires_at > now())
         and a.access_role in ('business_admin','manager','freelancer')
      union all
      select m.user_id, m.created_at from workspace_members m
       where m.workspace_id = new.workspace_id and (has_role(m.user_id,'admin') or has_role(m.user_id,'super_admin'))
    ) mg
    join partner_accounts pa on pa.user_id = mg.user_id and pa.status = 'active'
   where not exists (select 1 from workspaces w where w.id = new.workspace_id and w.owner_id = mg.user_id)
   order by mg.created_at limit 1;
  if pid is null then return new; end if;
  pct := cfg.percent; amt := round(new.amount * pct / 100, 2);
  ref := coalesce(new.stripe_invoice_id, new.reference_id, new.id::text);
  insert into partner_commissions(partner_id,workspace_id,plan_name,billing_period_start,billing_period_end,gross_amount,
      commission_percent,commission_amount,commission_status,is_first_payment,source_invoice_id,commission_kind)
    values (pid,new.workspace_id,coalesce(new.plan_name,'subscription'),coalesce(new.period_start,now()),coalesce(new.period_end,now()),
      new.amount,pct,amt,'pending_refund_window',false,ref,'management')
    on conflict do nothing;
  if found then
    update partner_wallets set pending_amount = coalesce(pending_amount,0) + amt, updated_at = now() where partner_id = pid;
  end if;
  return new;
end $$;
revoke all on function public.credit_management_commission() from public, anon, authenticated;
