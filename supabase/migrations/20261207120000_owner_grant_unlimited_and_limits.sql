-- owner_grant_package: p_days = -1 gives the package with no end date, and the
-- plan's limits (pricing_settings) are copied onto the subscription so an
-- Enterprise grant is truly unlimited (-1).
create or replace function public.owner_grant_package(p_user_id uuid, p_plan text, p_days integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_end timestamptz;
  v_plan record;
begin
  if not public.has_role(auth.uid(), 'super_admin'::app_role) then
    raise exception 'Only the Owner can grant packages';
  end if;
  if p_days is null or p_days < -1 or p_days > 3650 then
    raise exception 'Days must be -1 (no limit) or between 0 and 3650';
  end if;

  if p_days = 0 then
    update public.subscriptions
       set package_end_at = now(), updated_at = now()
     where user_id = p_user_id and payment_status = 'gift';
    insert into public.audit_logs (actor_id, action, target_id, target_type, metadata)
    values (auth.uid(), 'owner_package_stopped', p_user_id::text, 'subscription', jsonb_build_object('plan', p_plan));
    return jsonb_build_object('ok', true, 'stopped', true);
  end if;

  select * into v_plan from public.pricing_settings where plan_key = p_plan;
  if not found then
    raise exception 'Unknown plan: %', p_plan;
  end if;

  v_end := case when p_days = -1 then null else now() + make_interval(days => p_days) end;

  insert into public.subscriptions (user_id, plan, subscription_status, payment_status, payment_method,
                                    package_start_at, package_end_at, package_type,
                                    leads_limit, channels_limit, keywords_limit, updated_at)
  values (p_user_id, p_plan, 'active', 'gift', 'owner_grant', now(), v_end, 'owner_grant',
          coalesce(v_plan.leads_per_month_limit, 50), coalesce(v_plan.channels_limit, 2), coalesce(v_plan.keywords_limit, 5), now())
  on conflict (user_id) do update
     set plan = excluded.plan,
         subscription_status = 'active',
         payment_status = case when subscriptions.payment_status = 'paid' then 'paid' else 'gift' end,
         payment_method = case when subscriptions.payment_status = 'paid' then subscriptions.payment_method else 'owner_grant' end,
         package_start_at = now(),
         package_end_at = excluded.package_end_at,
         package_type = 'owner_grant',
         leads_limit = excluded.leads_limit,
         channels_limit = excluded.channels_limit,
         keywords_limit = excluded.keywords_limit,
         updated_at = now();

  insert into public.audit_logs (actor_id, action, target_id, target_type, metadata)
  values (auth.uid(), 'owner_package_granted', p_user_id::text, 'subscription',
          jsonb_build_object('plan', p_plan, 'days', p_days, 'ends_at', v_end, 'no_limit', p_days = -1));

  return jsonb_build_object('ok', true, 'plan', p_plan, 'ends_at', v_end, 'no_limit', p_days = -1);
end;
$$;

revoke all on function public.owner_grant_package(uuid, text, integer) from public, anon;
grant execute on function public.owner_grant_package(uuid, text, integer) to authenticated;
