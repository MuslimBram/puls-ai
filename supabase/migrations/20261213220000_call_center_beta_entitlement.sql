-- Register the existing provider-specific setup for customer plans.
INSERT INTO public.channel_registry (
  id, name, category, description, integration_status, is_available,
  min_plan, supported_modes, professional_capabilities, account_type_label
)
VALUES (
  'voip', 'Call Center (Beta)', 'telephony',
  'Connect Twilio, Telnyx, Plivo, Vonage, or Custom SIP.',
  'setup_ready', true, 'standard', '["professional"]'::jsonb, '[]'::jsonb, 'Phone line'
)
ON CONFLICT (id) DO NOTHING;

UPDATE public.pricing_settings
SET channels_limit = 2
WHERE plan_key = 'standard' AND (channels_limit IS NULL OR channels_limit BETWEEN 0 AND 1);

-- VoIP inserts from the credential function use the service role. Count
-- them against the same workspace allowance as ordinary channel inserts.
CREATE OR REPLACE FUNCTION public.channels_enforce_workspace_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_owner uuid;
  v_plan text;
  v_limit integer;
  v_current integer;
BEGIN
  IF NEW.workspace_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('workspace-channel-insert:' || NEW.workspace_id::text, 0));
  END IF;

  IF has_role(auth.uid(), 'admin'::app_role)
     OR has_role(auth.uid(), 'super_admin'::app_role) THEN
    RETURN NEW;
  END IF;

  IF auth.role() = 'service_role' THEN
    IF NEW.channel_type <> 'voip'
       OR has_role(NEW.user_id, 'admin'::app_role)
       OR has_role(NEW.user_id, 'super_admin'::app_role) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.workspace_id IS NULL THEN
    RAISE EXCEPTION 'channels.workspace_id is required for limit enforcement';
  END IF;

  SELECT owner_id INTO v_owner FROM public.workspaces WHERE id = NEW.workspace_id;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'workspace % does not exist', NEW.workspace_id;
  END IF;

  v_plan := public.effective_plan_for_user(v_owner);
  SELECT channels_limit INTO v_limit
    FROM public.pricing_settings WHERE plan_key = v_plan;
  IF v_limit IS NULL THEN
    SELECT channels_limit INTO v_limit FROM public.pricing_settings WHERE plan_key = 'standard';
  END IF;

  IF v_limit IS NULL OR v_limit = -1 THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_current FROM public.channels WHERE workspace_id = NEW.workspace_id;
  IF v_current >= v_limit THEN
    RAISE EXCEPTION 'Channel limit reached (%/%) for plan %. Upgrade to add more channels.',
      v_current, v_limit, v_plan USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$function$;
