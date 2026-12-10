-- Owner rules (2026-12-07):
-- 1. The Owner (super_admin) can give any account a package for a set time,
--    or stop it. Stored like a gift: payment_status='gift', package_end_at.
-- 2. After the 7-day free trial ends without payment the account has no
--    access (enforced in the app), stays registered with its connections for
--    3 months, and is then deleted by cleanup_expired_unpaid_accounts().
-- 3. Earnings can be withdrawn only once the balance has passed 10,000 ALL.

-- 1 ── Owner grants / stops a package ─────────────────────────────────────
create or replace function public.owner_grant_package(p_user_id uuid, p_plan text, p_days integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_end timestamptz;
begin
  if not public.has_role(auth.uid(), 'super_admin'::app_role) then
    raise exception 'Only the Owner can grant packages';
  end if;
  if p_days is null or p_days < 0 or p_days > 3650 then
    raise exception 'Days must be between 0 and 3650';
  end if;
  if p_days > 0 and not exists (select 1 from public.pricing_settings where plan_key = p_plan) then
    raise exception 'Unknown plan: %', p_plan;
  end if;

  v_end := now() + make_interval(days => p_days);

  if p_days = 0 then
    -- Stop an Owner-granted package now. Paid subscriptions are not touched.
    update public.subscriptions
       set package_end_at = now(), updated_at = now()
     where user_id = p_user_id and payment_status = 'gift';
  else
    insert into public.subscriptions (user_id, plan, subscription_status, payment_status, payment_method,
                                      package_start_at, package_end_at, package_type, updated_at)
    values (p_user_id, p_plan, 'active', 'gift', 'owner_grant', now(), v_end, 'owner_grant', now())
    on conflict (user_id) do update
       set plan = excluded.plan,
           subscription_status = 'active',
           payment_status = case when subscriptions.payment_status = 'paid' then 'paid' else 'gift' end,
           payment_method = case when subscriptions.payment_status = 'paid' then subscriptions.payment_method else 'owner_grant' end,
           package_start_at = now(),
           package_end_at = excluded.package_end_at,
           package_type = 'owner_grant',
           updated_at = now();
  end if;

  insert into public.audit_logs (actor_id, action, target_id, target_type, metadata)
  values (auth.uid(), case when p_days = 0 then 'owner_package_stopped' else 'owner_package_granted' end,
          p_user_id::text, 'subscription',
          jsonb_build_object('plan', p_plan, 'days', p_days, 'ends_at', case when p_days = 0 then now() else v_end end));

  return jsonb_build_object('ok', true, 'plan', p_plan, 'ends_at', case when p_days = 0 then now() else v_end end);
end;
$$;

revoke all on function public.owner_grant_package(uuid, text, integer) from public, anon;
grant execute on function public.owner_grant_package(uuid, text, integer) to authenticated;

-- 2 ── Keep unpaid accounts 3 months after the trial (or a granted package) ends
create or replace function public.deletion_candidate_accounts()
returns table(user_id uuid, created_at timestamp with time zone, payment_status text, plan text, age interval,
              payment_evidence text, has_paypal_attempt boolean, excluded_reason text)
language sql
stable security definer
set search_path to 'public'
as $function$
  select
    s.user_id,
    s.created_at,
    s.payment_status,
    s.plan,
    now() - s.created_at as age,
    public.subscription_payment_evidence(s.user_id) as payment_evidence,
    exists (select 1 from public.paypal_transactions t where t.user_id = s.user_id) as has_paypal_attempt,
    case
      when exists (select 1 from public.user_roles ur
                   where ur.user_id = s.user_id
                     and ur.role in ('admin','super_admin')) then 'role_admin'
      when exists (select 1 from public.user_roles ur
                   where ur.user_id = s.user_id and ur.role = 'ambassador') then 'role_ambassador'
      when public.subscription_payment_evidence(s.user_id) <> 'none' then 'payment_evidence'
      when coalesce(s.stripe_customer_id,'') <> '' then 'stripe_customer'
      when s.payment_status = 'gift' and (s.package_end_at is null or s.package_end_at > now()) then 'gift_active'
      when coalesce(s.plan,'free') not in ('free','standard_trial') and s.payment_status <> 'gift' then 'paid_plan'
      when s.payment_status = 'paid' then 'payment_status_paid'
      when exists (select 1 from public.paypal_transactions t where t.user_id = s.user_id) then 'paypal_attempt_unresolved'
      -- Access ends with the trial (7 days) or a granted package; the account
      -- and its connections are kept for 3 months after that.
      when greatest(coalesce(s.trial_end, s.created_at + interval '7 days'),
                    coalesce(s.package_end_at, '-infinity'::timestamptz)) >= now() - interval '3 months'
        then 'within_3_month_retention'
      when s.payment_status not in ('trial','unpaid','expired','gift') then 'status_not_eligible'
      else null                                    -- null = genuinely deletable
    end as excluded_reason
  from public.subscriptions s;
$function$;

-- Keep the audit reason in step with the new rule.
do $mig$
declare d text;
begin
  d := pg_get_functiondef('public.cleanup_expired_unpaid_accounts()'::regprocedure);
  if position('No payment within 30 days of registration' in d) > 0 then
    d := replace(d, 'No payment within 30 days of registration',
                    'No payment; 3 months passed after the trial or package ended');
    execute d;
  end if;
end
$mig$;

-- 3 ── Withdrawals only after the balance has passed 10,000 ALL ────────────
-- Non-ALL wallets are compared at the owner-set reference rate (1 EUR = 88 ALL,
-- 1 USD = 80 ALL), the same rate the app shows.
create or replace function public.withdrawal_min_balance_all()
returns numeric language sql immutable as $$ select 10000::numeric $$;

create or replace function public.enforce_withdrawal_min_balance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance numeric;
  v_currency text;
  v_balance_all numeric;
begin
  if TG_TABLE_NAME = 'payout_requests' then
    select current_balance into v_balance from public.partner_wallets where partner_id = NEW.partner_id;
    v_currency := 'ALL';
  else
    select current_balance, currency into v_balance, v_currency from public.user_wallets where id = NEW.wallet_id;
  end if;

  v_balance_all := coalesce(v_balance, 0) * case upper(coalesce(v_currency, 'ALL'))
                     when 'EUR' then 88 when 'USD' then 80 else 1 end;

  if v_balance_all < public.withdrawal_min_balance_all() then
    raise exception 'Withdrawal is possible once the balance passes 10,000 ALL (current balance: % ALL)',
      round(v_balance_all);
  end if;
  return NEW;
end;
$$;

drop trigger if exists trg_payout_requests_min_balance on public.payout_requests;
create trigger trg_payout_requests_min_balance
  before insert on public.payout_requests
  for each row execute function public.enforce_withdrawal_min_balance();

drop trigger if exists trg_withdrawal_requests_min_balance on public.withdrawal_requests;
create trigger trg_withdrawal_requests_min_balance
  before insert on public.withdrawal_requests
  for each row execute function public.enforce_withdrawal_min_balance();
