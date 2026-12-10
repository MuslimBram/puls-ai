-- Commission safety fixes (policy-independent; the 2026-12-06 rates are unchanged).
--
--  1. Admin approval/cancellation of a commission is atomic and idempotent.
--     Before, the browser updated the status and the wallet in separate calls,
--     so a double click could credit the same commission twice.
--  2. Refunds and chargebacks reverse the commissions generated from that
--     invoice. Unpaid commissions are cancelled; approved/paid ones are clawed
--     back with a negative wallet transaction. History is never deleted.
--  3. One billing_history row per Stripe invoice, so a re-delivered invoice can
--     never create a second management commission or a second payment row.
--
-- PREPARED ONLY: run on staging first; do not apply to Production without
-- separate authorization.

begin;

alter table public.partner_commissions
  add column if not exists reversal_reason text,
  add column if not exists reversed_at timestamptz,
  add column if not exists reversed_amount numeric(10,2);

-- ── 1. Admin approve / cancel ───────────────────────────────────────────────
create or replace function public.admin_approve_partner_commission(_commission_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  c public.partner_commissions%rowtype;
begin
  if not (public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'super_admin')) then
    raise exception 'admin role required';
  end if;
  -- Same MFA rule as the money tables (20261206181000_aal2_required_on_money_tables).
  if not public.is_aal2() then
    raise exception 'MFA (AAL2) session required';
  end if;

  select * into c from public.partner_commissions where id = _commission_id for update;
  if not found then return 'not_found'; end if;
  if c.commission_status <> 'pending' or c.commission_amount <= 0 then return 'not_pending'; end if;
  if exists (select 1 from public.partner_accounts where id = c.partner_id and status <> 'active') then
    return 'partner_inactive';
  end if;

  update public.partner_commissions set commission_status = 'approved' where id = c.id;

  insert into public.partner_wallets (partner_id) values (c.partner_id) on conflict (partner_id) do nothing;
  update public.partner_wallets
  set current_balance = current_balance + c.commission_amount,
      lifetime_earnings = lifetime_earnings + c.commission_amount,
      pending_amount = greatest(0, pending_amount - c.commission_amount),
      updated_at = now()
  where partner_id = c.partner_id;

  insert into public.partner_wallet_transactions (partner_id, type, amount, reference_id, description)
  values (c.partner_id, 'commission_credit', c.commission_amount, c.id,
          'Commission approved: ' || coalesce(c.commission_kind, 'referral') || ' · ' || c.plan_name);
  return 'approved';
end;
$$;

-- Internal: cancel (not yet paid out) or claw back (approved/paid) one commission.
create or replace function public.reverse_partner_commission(_commission_id uuid, _amount numeric, _reason text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  c public.partner_commissions%rowtype;
  v_amount numeric;
begin
  if _reason not in ('refund', 'chargeback', 'fraud', 'admin') then
    raise exception 'invalid reversal reason %', _reason;
  end if;
  select * into c from public.partner_commissions where id = _commission_id for update;
  if not found then return 'not_found'; end if;
  if c.commission_status in ('cancelled', 'reversed') then return 'already_reversed'; end if;

  v_amount := round(least(greatest(coalesce(_amount, c.commission_amount), 0), c.commission_amount), 2);

  if c.commission_status in ('approved', 'paid') then
    update public.partner_commissions
    set commission_status = 'reversed', reversal_reason = _reason, reversed_at = now(), reversed_amount = v_amount
    where id = c.id;
    update public.partner_wallets
    set current_balance = current_balance - v_amount,
        lifetime_earnings = greatest(0, lifetime_earnings - v_amount),
        updated_at = now()
    where partner_id = c.partner_id;
    insert into public.partner_wallet_transactions (partner_id, type, amount, reference_id, description)
    values (c.partner_id, 'commission_reversal', -v_amount, c.id, 'Commission reversed: ' || _reason);
  else
    update public.partner_commissions
    set commission_status = 'cancelled', reversal_reason = _reason, reversed_at = now(), reversed_amount = c.commission_amount
    where id = c.id;
    update public.partner_wallets
    set pending_amount = greatest(0, pending_amount - c.commission_amount), updated_at = now()
    where partner_id = c.partner_id;
  end if;
  return 'reversed';
end;
$$;

create or replace function public.admin_cancel_partner_commission(_commission_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
begin
  if not (public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'super_admin')) then
    raise exception 'admin role required';
  end if;
  if not public.is_aal2() then
    raise exception 'MFA (AAL2) session required';
  end if;
  return public.reverse_partner_commission(_commission_id, null, 'admin');
end;
$$;

-- ── 2. Refund / chargeback of one invoice ───────────────────────────────────
-- Reverses every commission generated from the invoice (referral first
-- payment and management). Partial refunds are reversed pro rata, only once.
create or replace function public.reverse_commissions_for_invoice(
  _workspace_id uuid,
  _invoice_ref text,
  _paid_amount numeric,
  _refunded_amount numeric,
  _reason text
) returns integer
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_ratio numeric;
  v_count integer := 0;
begin
  if _invoice_ref is null or _invoice_ref = '' then return 0; end if;
  v_ratio := case
    when _reason <> 'refund' or coalesce(_paid_amount, 0) <= 0 or coalesce(_refunded_amount, _paid_amount) >= _paid_amount then 1
    else greatest(0, _refunded_amount) / _paid_amount
  end;
  for r in
    select id, commission_amount from public.partner_commissions
    where source_invoice_id = _invoice_ref
      and (_workspace_id is null or workspace_id = _workspace_id)
      and commission_status not in ('cancelled', 'reversed')
  loop
    if public.reverse_partner_commission(r.id, round(r.commission_amount * v_ratio, 2), _reason) = 'reversed' then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.admin_approve_partner_commission(uuid) from public, anon;
revoke all on function public.admin_cancel_partner_commission(uuid) from public, anon;
grant execute on function public.admin_approve_partner_commission(uuid) to authenticated;
grant execute on function public.admin_cancel_partner_commission(uuid) to authenticated;
revoke all on function public.reverse_partner_commission(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.reverse_commissions_for_invoice(uuid, text, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.reverse_partner_commission(uuid, numeric, text) to service_role;
grant execute on function public.reverse_commissions_for_invoice(uuid, text, numeric, numeric, text) to service_role;

-- Payout approval: same double-click problem (the wallet was debited from the
-- browser before the status changed). Atomic, only from 'requested'.
create or replace function public.admin_approve_payout(_payout_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  p public.payout_requests%rowtype;
  v_balance numeric;
begin
  if not (public.has_role(auth.uid(), 'admin') or public.has_role(auth.uid(), 'super_admin')) then
    raise exception 'admin role required';
  end if;
  if not public.is_aal2() then
    raise exception 'MFA (AAL2) session required';
  end if;
  select * into p from public.payout_requests where id = _payout_id for update;
  if not found then return 'not_found'; end if;
  if p.payout_status <> 'requested' then return 'not_requested'; end if;

  select current_balance into v_balance from public.partner_wallets where partner_id = p.partner_id for update;
  if v_balance is null or v_balance < p.requested_amount then return 'insufficient_balance'; end if;

  update public.partner_wallets
  set current_balance = current_balance - p.requested_amount, updated_at = now()
  where partner_id = p.partner_id;
  insert into public.partner_wallet_transactions (partner_id, type, amount, reference_id, description)
  values (p.partner_id, 'payout', -p.requested_amount, p.id, 'Payout approved');
  update public.payout_requests set payout_status = 'approved', processed_at = now() where id = p.id;
  return 'approved';
end;
$$;
revoke all on function public.admin_approve_payout(uuid) from public, anon;
grant execute on function public.admin_approve_payout(uuid) to authenticated;

-- ── 3. One payment row per Stripe invoice ───────────────────────────────────
do $$
begin
  if exists (
    select stripe_invoice_id from public.billing_history
    where stripe_invoice_id is not null
    group by stripe_invoice_id having count(*) > 1
  ) then
    raise warning 'billing_history has duplicate stripe_invoice_id rows; unique index NOT created — dedupe first';
  else
    create unique index if not exists billing_history_stripe_invoice_unique
      on public.billing_history (stripe_invoice_id) where stripe_invoice_id is not null;
  end if;
end $$;

commit;
