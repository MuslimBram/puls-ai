-- Payment Health always showed "Billing consistency: forbidden".
-- EXECUTE on billing_consistency_report() is granted only to service_role
-- (20260824224500), but the function body still required an admin auth.uid(),
-- which a service-role call never has. The payment-health-check edge function
-- verifies admin/super_admin before calling, so let service_role through.
DO $mig$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.billing_consistency_report()'::regprocedure);
  IF position('service_role' in d) = 0 THEN
    d := replace(d,
      'IF NOT (has_role(auth.uid(), ''admin''::app_role)',
      'IF coalesce(auth.role(), '''') <> ''service_role'' AND NOT (has_role(auth.uid(), ''admin''::app_role)');
    EXECUTE d;
  END IF;
END
$mig$;
