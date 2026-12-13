/**
 * telephony-webhook — standalone entry point for the Telnyx / Plivo / Vonage /
 * Custom SIP call-control handler. Not deployed today (the Supabase plan has
 * no room for new functions); the same handler is served by
 * twilio-inbound-call. Kept so it can be deployed on its own later.
 */
import { handleTelephonyWebhook } from "../_shared/telephony/webhook-handler.ts";

Deno.serve(handleTelephonyWebhook);
