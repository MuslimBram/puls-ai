-- LEAH is bought separately from the Pulse AI plans. This catalog says what each
-- LEAH plan includes and which Stripe Price sells it. It holds NO prices: the
-- amount lives in Stripe (stripe_price_id). A plan is sold only when
-- is_active = true AND stripe_price_id is set, so the table is safe while empty.

create table if not exists public.leah_billing_plans (
  plan_key text primary key check (plan_key ~ '^[a-z0-9_]{2,40}$'),
  name text not null check (length(name) between 1 and 80),
  description text check (description is null or length(description) <= 400),
  stripe_price_id text check (stripe_price_id is null or stripe_price_id ~ '^price_[A-Za-z0-9]+$'),
  concurrency_limit integer not null default 1 check (concurrency_limit between 1 and 128),
  included_monthly_tokens bigint not null default 0 check (included_monthly_tokens >= 0),
  storage_bytes_limit bigint not null default 0 check (storage_bytes_limit >= 0),
  included_monthly_deploys bigint not null default 0 check (included_monthly_deploys >= 0),
  -- byok: the customer brings their own AI key and pays the AI provider directly.
  ai_funding_mode text not null default 'byok' check (ai_funding_mode in ('byok','managed','hybrid')),
  is_active boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.leah_billing_plans enable row level security;
alter table public.leah_billing_plans force row level security;
revoke all on public.leah_billing_plans from public, anon, authenticated;
grant all on public.leah_billing_plans to service_role;

-- Copies a plan's limits onto the workspace entitlement after a paid activation.
-- Service-only: called by the Stripe webhook after leah_apply_billing_entitlement_event.
create or replace function public.leah_apply_plan_limits(_workspace_id uuid, _plan_key text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  _plan public.leah_billing_plans%rowtype;
  _rows integer;
begin
  select * into _plan from public.leah_billing_plans where plan_key = _plan_key;
  if not found then return false; end if;

  update public.leah_workspace_entitlements e
  set concurrency_limit = _plan.concurrency_limit,
      included_monthly_tokens = _plan.included_monthly_tokens,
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
