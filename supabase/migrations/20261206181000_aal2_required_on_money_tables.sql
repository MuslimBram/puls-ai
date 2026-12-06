-- Backend MFA enforcement: money tables require an AAL2 (MFA-verified) session, not just the browser check.
-- service_role and SECURITY DEFINER functions are unaffected.
create or replace function public.is_aal2() returns boolean language sql stable as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
$$;
grant execute on function public.is_aal2() to authenticated, anon;

do $$
declare t text;
begin
  -- all commands
  foreach t in array array['payout_requests','partner_wallets','partner_wallet_transactions','partner_commissions','platform_wallet','owner_wallets','revenue_transactions'] loop
    if to_regclass('public.'||t) is not null then
      execute format('drop policy if exists aal2_required on public.%I', t);
      execute format('create policy aal2_required on public.%I as restrictive for all to authenticated using ((select public.is_aal2())) with check ((select public.is_aal2()))', t);
    end if;
  end loop;
  -- writes only (reads stay open to the existing policies)
  foreach t in array array['commission_settings','white_label_licenses','revenue_split_config'] loop
    if to_regclass('public.'||t) is not null then
      execute format('drop policy if exists aal2_required_ins on public.%I', t);
      execute format('drop policy if exists aal2_required_upd on public.%I', t);
      execute format('drop policy if exists aal2_required_del on public.%I', t);
      execute format('create policy aal2_required_ins on public.%I as restrictive for insert to authenticated with check ((select public.is_aal2()))', t);
      execute format('create policy aal2_required_upd on public.%I as restrictive for update to authenticated using ((select public.is_aal2())) with check ((select public.is_aal2()))', t);
      execute format('create policy aal2_required_del on public.%I as restrictive for delete to authenticated using ((select public.is_aal2()))', t);
    end if;
  end loop;
end $$;
