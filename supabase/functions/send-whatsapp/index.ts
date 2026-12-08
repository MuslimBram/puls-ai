import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { getServiceKey } from "../_shared/admin-client.ts";
import { decryptIfNeeded } from "../_shared/token-utils.ts";
import {
  claimDispatch,
  finalizeFailedDispatch,
  isInternalDispatchRequest,
  resolveInternalDispatch,
  settleDispatch,
  type InternalDispatchContext,
} from "../_shared/internal-dispatch.ts";

const ALLOW_ANY_ORIGIN = false;
const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: ALLOW_ANY_ORIGIN });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    getServiceKey()!,
    { auth: { persistSession: false } },
  );

  const jsonHeaders = { ...getCors(req), "Content-Type": "application/json" };
  let internalCtx: InternalDispatchContext | null = null;
  let dispatchOpen = false;
  let providerStatus: number | null = null;

  try {
    const body = await req.json() as Record<string, unknown>;

    const {
      to,
      message,
      type = "text",
      template_name,
      template_language = "en",
      template_params,
      media_url,
      media_caption,
      buttons,
    } = body as Record<string, any>;

    if (!to) throw new Error("'to' phone number is required");

    let actorUserId: string;
    let workspaceId: string;
    let channel: Record<string, any>;

    // ── Trusted internal orchestration route ────────────────────────────────
    // Chosen before any user-JWT work so a service-role Authorization header is
    // never fed to auth.getUser(). Identity, workspace, channel and credentials
    // are all resolved server-side inside resolveInternalDispatch.
    if (isInternalDispatchRequest(req)) {
      const resolved = await resolveInternalDispatch(supabase, req, body, "whatsapp");
      if ("fail" in resolved) {
        return new Response(resolved.fail.body, { status: resolved.fail.status, headers: jsonHeaders });
      }
      internalCtx = resolved.context;
      actorUserId = internalCtx.actorUserId;
      workspaceId = internalCtx.workspaceId;
      channel = internalCtx.channel;

      const claim = await claimDispatch(supabase, internalCtx, "inbound-ai-reply");
      if (!claim.claimed) {
        // Replay: report the original outcome instead of sending again.
        return new Response(JSON.stringify({
          ok: claim.status !== "failed",
          replayed: true,
          dispatch_status: claim.status,
          message_id: claim.providerMessageId,
        }), { status: claim.status === "failed" ? 409 : 200, headers: jsonHeaders });
      }
      dispatchOpen = true;
    } else {
      // ── User route (unchanged) ────────────────────────────────────────────
      const authHeader = req.headers.get("Authorization");
      if (!authHeader?.startsWith("Bearer ")) throw new Error("Missing authorization");
      const { data: { user }, error: authErr } = await supabase.auth.getUser(authHeader.slice(7));
      if (authErr || !user) throw new Error("Unauthorized");

      const workspace_id = typeof body.workspace_id === "string" ? body.workspace_id : "";
      const bodyChannelId = typeof body.channel_id === "string" ? body.channel_id : "";
      if (!workspace_id) throw new Error("workspace_id is required");

      const [{ data: member }, { data: owned }] = await Promise.all([
        supabase.rpc("is_workspace_member", { _user_id: user.id, _workspace_id: workspace_id }),
        supabase.from("workspaces").select("id").eq("id", workspace_id).eq("owner_id", user.id).maybeSingle(),
      ]);
      if (!member && !owned) throw new Error("Forbidden: not a workspace member");

      let channelQuery = supabase
        .from("channels")
        .select("id, settings, credentials_encrypted, workspace_id")
        .eq("workspace_id", workspace_id)
        .eq("channel_type", "whatsapp")
        .eq("is_enabled", true);
      if (bodyChannelId) channelQuery = channelQuery.eq("id", bodyChannelId);

      const { data: channels, error: channelError } = await channelQuery.limit(2);
      if (channelError) throw channelError;
      if (!channels?.length) throw new Error("WhatsApp not configured for this workspace");
      if (!bodyChannelId && channels.length > 1) throw new Error("Multiple WhatsApp channels found; channel_id is required");

      actorUserId = user.id;
      workspaceId = workspace_id;
      channel = channels[0] as Record<string, any>;
    }

    const settings = (channel.settings as Record<string, any> | null) || {};
    const encrypted = (channel.credentials_encrypted as Record<string, any> | null) || {};
    const encryptedToken = typeof encrypted.access_token === "string" ? encrypted.access_token : "";
    const legacyToken = typeof settings.access_token === "string" ? settings.access_token : "";
    const tokenValue = encryptedToken || legacyToken;
    const phoneNumberId = String(settings.phone_number_id || settings.waba_phone_number_id || "");

    if (!tokenValue || !phoneNumberId) {
      throw new Error("WhatsApp credentials are incomplete. Reconnect the channel securely.");
    }
    const accessToken = await decryptIfNeeded(tokenValue);

    let payload: any = { messaging_product: "whatsapp", to };
    if (type === "template" && template_name) {
      payload.type = "template";
      payload.template = { name: template_name, language: { code: template_language } };
      if (template_params?.length) {
        payload.template.components = [{
          type: "body",
          parameters: template_params.map((p: string) => ({ type: "text", text: p })),
        }];
      }
    } else if (type === "image" && media_url) {
      payload.type = "image";
      payload.image = { link: media_url, caption: media_caption || "" };
    } else if (type === "document" && media_url) {
      payload.type = "document";
      payload.document = { link: media_url, caption: media_caption || "" };
    } else {
      if (!message) throw new Error("'message' is required for text messages");
      // Reply buttons: at most 3, title at most 20 chars, body at most 1024
      // chars. Past those limits the same text goes out as plain text and the
      // contact answers by typing.
      const replyButtons = Array.isArray(buttons)
        ? buttons.filter((b: any) => b && typeof b.id === "string" && typeof b.title === "string" && b.title.length <= 20).slice(0, 3)
        : [];
      if (replyButtons.length && String(message).length <= 1024) {
        payload.type = "interactive";
        payload.interactive = {
          type: "button",
          body: { text: message },
          action: { buttons: replyButtons.map((b: any) => ({ type: "reply", reply: { id: b.id, title: b.title } })) },
        };
      } else {
        payload.type = "text";
        payload.text = { body: message, preview_url: true };
      }
    }

    const waRes = await fetch(`https://graph.facebook.com/v19.0/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    providerStatus = waRes.status;
    const waData = await waRes.json();
    if (!waRes.ok) {
      throw new Error(waData?.error?.message || "WhatsApp API error");
    }

    const providerMessageId = waData.messages?.[0]?.id;
    if (internalCtx) {
      await settleDispatch(supabase, internalCtx.dispatchId, "sent", providerMessageId ?? null);
      dispatchOpen = false;
    }

    const { data: threadId } = await supabase.rpc("upsert_conversation_thread", {
      _user_id: actorUserId,
      _workspace_id: workspaceId,
      _channel_type: "whatsapp",
      _contact_identifier: to,
      _contact_name: null,
      _message_preview: message || `[${type}]`,
      _direction: "outbound",
    });

    const outboundMetadata: Record<string, unknown> = {};
    if (internalCtx) {
      outboundMetadata.ai_reply_job_id = body.ai_reply_job_id ?? null;
      outboundMetadata.in_reply_to_inbox_message_id = internalCtx.inboxMessageId;
      outboundMetadata.dispatch_id = internalCtx.dispatchId;
      if (body.consent_question === true) outboundMetadata.consent_question = true;
    }

    const { data: inboxMsg } = await supabase.from("inbox_messages").insert({
      user_id: actorUserId,
      workspace_id: workspaceId,
      channel_id: channel.id,
      channel_type: "whatsapp",
      source_name: "WhatsApp",
      sender_name: internalCtx ? "Pulse AI" : "You",
      sender_identifier: phoneNumberId,
      message_content: message || `[${type}: ${template_name || media_url || ""}]`,
      message_timestamp: new Date().toISOString(),
      is_unread: false,
      status: "sent",
      direction: "outbound",
      delivery_status: "sent",
      provider_message_id: providerMessageId,
      thread_id: threadId || null,
      ...(internalCtx ? { metadata: outboundMetadata } : {}),
    } as any).select("id").single();

    if (providerMessageId && inboxMsg) {
      await supabase.from("message_delivery_states").insert({
        user_id: actorUserId,
        workspace_id: workspaceId,
        inbox_message_id: inboxMsg.id,
        channel_type: "whatsapp",
        direction: "outbound",
        provider_message_id: providerMessageId,
        delivery_status: "sent",
      } as any);
    }

    return new Response(JSON.stringify({
      ok: true,
      message_id: providerMessageId,
      inbox_message_id: inboxMsg?.id ?? null,
    }), { headers: jsonHeaders });
  } catch (e) {
    // An open claim must be closed out, otherwise the orchestrator's retry is
    // refused as a replay forever. Whether it is released or kept depends on
    // whether the provider definitively refused the message.
    if (internalCtx && dispatchOpen) {
      await finalizeFailedDispatch(supabase, internalCtx, providerStatus, "send_failed");
    }
    console.error("[SEND-WA] Error:", e);
    const message = e instanceof Error ? e.message : "Unknown";
    const status = message.startsWith("Forbidden") ? 403 : message === "Unauthorized" || message === "Missing authorization" ? 401 : 500;
    return new Response(JSON.stringify({ error: message }), { status, headers: jsonHeaders });
  }
});
