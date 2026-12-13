-- LEAH is paid with PayPal. The catalog keeps the base price in lek and the euro/dollar
-- amounts the same way pricing_settings does for the business packages
-- (monthly_price_all / _eur / _usd). PayPal charges the euro amount.
-- A plan is sold only when is_active and it has an euro price and a points allowance.

alter table public.leah_billing_plans
  add column if not exists monthly_price_all numeric(12,2) check (monthly_price_all is null or monthly_price_all > 0),
  add column if not exists monthly_price_eur numeric(12,2) check (monthly_price_eur is null or monthly_price_eur > 0),
  add column if not exists monthly_price_usd numeric(12,2) check (monthly_price_usd is null or monthly_price_usd > 0),
  add column if not exists points_per_month integer not null default 0 check (points_per_month >= 0),
  -- How many model tokens one point is worth. Set from measured cost; 0 means "use included_monthly_tokens as is".
  add column if not exists tokens_per_point bigint not null default 0 check (tokens_per_point >= 0),
  add column if not exists paypal_plan_id text check (paypal_plan_id is null or paypal_plan_id ~ '^P-[A-Za-z0-9]+$'),
  -- The euro price the PayPal plan was created with. PayPal plans cannot change price,
  -- so a different monthly_price_eur makes the next checkout create a new plan.
  add column if not exists paypal_plan_price_eur numeric(12,2);

-- Copies a plan's limits onto the workspace entitlement after a paid activation.
create or replace function public.leah_apply_plan_limits(_workspace_id uuid, _plan_key text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _plan public.leah_billing_plans%rowtype;
  _tokens bigint;
  _rows integer;
begin
  select * into _plan from public.leah_billing_plans where plan_key = _plan_key;
  if not found then return false; end if;

  _tokens := case
    when _plan.points_per_month > 0 and _plan.tokens_per_point > 0
      then _plan.points_per_month::bigint * _plan.tokens_per_point
    else _plan.included_monthly_tokens
  end;

  update public.leah_workspace_entitlements e
  set concurrency_limit = _plan.concurrency_limit,
      included_monthly_tokens = _tokens,
      storage_bytes_limit = _plan.storage_bytes_limit,
      included_monthly_deploys = _plan.included_monthly_deploys,
      ai_funding_mode = _plan.ai_funding_mode,
      updated_at = clock_timestamp()
  where e.workspace_id = _workspace_id and e.source = 'billing';
  get diagnostics _rows = row_count;
  return _rows > 0;
end;
$$;

revoke all on function public.leah_apply_plan_limits(uuid, text) from public, anon, authenticated;
grant execute on function public.leah_apply_plan_limits(uuid, text) to service_role;
