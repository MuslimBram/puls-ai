-- Commission model (owner decision 2026-12-06), applied on whatever package the business pays:
--   15% referral commission (first payment, existing behaviour), 20% management commission,
--   15% discount for referrers who qualify. Each amount is taken out of Pulse AI's share and credited to the beneficiary;
--   the rest stays with Pulse AI.
create table if not exists public.commission_settings (
  key text primary key,
  percent numeric not null check (percent >= 0 and percent <= 100),
  first_payment_only boolean not null default false,
  note text,
  updated_at timestamptz not null default now()
);
alter table public.commission_settings enable row level security;
drop policy if exists "read commission settings" on public.commission_settings;
create policy "read commission settings" on public.commission_settings for select to authenticated using (true);
drop policy if exists "admins manage commission settings" on public.commission_settings;
create policy "admins manage commission settings" on public.commission_settings for all to authenticated
  using (has_role(auth.uid(),'admin') or has_role(auth.uid(),'super_admin'))
  with check (has_role(auth.uid(),'admin') or has_role(auth.uid(),'super_admin'));
insert into public.commission_settings(key,percent,first_payment_only,note) values
  ('referral',15,true,'Referral commission: first payment of the referred business only'),
  ('management',20,false,'Management commission: every payment while the manager is assigned to the business'),
  ('referral_discount',15,false,'Discount for qualifying referrers on their own bill')
on conflict (key) do update set percent=excluded.percent, first_payment_only=excluded.first_payment_only, note=excluded.note, updated_at=now();

alter table public.partner_accounts alter column commission_rate set default 15;
alter table public.partner_accounts alter column referral_discount_percent set default 15;

alter table public.partner_commissions add column if not exists commission_kind text not null default 'referral'
  check (commission_kind in ('referral','management'));
create unique index if not exists partner_commissions_mgmt_invoice_unique
  on public.partner_commissions (partner_id, workspace_id, source_invoice_id) where commission_kind = 'management';

-- Management commission: when a payment is recorded for a business, the active manager/admin/freelancer assigned to it earns the rate.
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
  select pa.id into pid
    from workspace_access_assignments a
    join partner_accounts pa on pa.user_id = a.user_id and pa.status = 'active'
   where a.workspace_id = new.workspace_id and a.is_active and (a.expires_at is null or a.expires_at > now())
     and a.access_role in ('business_admin','manager','freelancer')
     and not exists (select 1 from workspaces w where w.id = new.workspace_id and w.owner_id = a.user_id)
   order by a.created_at limit 1;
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
drop trigger if exists billing_history_management_commission on public.billing_history;
create trigger billing_history_management_commission after insert on public.billing_history
  for each row execute function public.credit_management_commission();
