-- Point the admin notification for a submitted manual payment at the new
-- /admin/payments page (the old /admin/payments link had no page behind it).
CREATE OR REPLACE FUNCTION public.notify_admin_on_payment_submission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.status = 'submitted' AND (OLD.status IS NULL OR OLD.status = 'pending_payment') THEN
    INSERT INTO business_notifications (user_id, title, message, notification_type, category, action_url)
    SELECT DISTINCT ur.user_id,
           'Pagesë e re për t''u konfirmuar: ' || NEW.reference_id,
           'Klienti shënoi pagesën ' || NEW.payment_method || ' prej ' ||
           NEW.charged_amount || ' ' || NEW.charged_currency ||
           ' për paketën ' || NEW.plan_key || '. Referenca: ' || NEW.reference_id,
           'info', 'billing', '/admin/payments'
    FROM user_roles ur
    WHERE ur.role IN ('admin', 'super_admin');
  END IF;
  RETURN NEW;
END;
$function$;
