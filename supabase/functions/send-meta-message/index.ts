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

const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: false });
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...getCors(req), "Content-Type": "application/json" },
});

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {};
}

/** Messenger quick replies: only text buttons with a short title and payload. */
function quickReplies(value: unknown): Array<Record<string, string>> {
  if (!Array.isArray(value)) return [];
  return value
    .map(asRecord)
    .filter((q) => typeof q.title === "string" && q.title.trim())
    .slice(0, 13)
    .map((q) => ({
      content_type: "text",
      title: String(q.title).slice(0, 20),
      payload: typeof q.payload === "string" && q.payload ? q.payload.slice(0, 1000) : String(q.title),
    }));
}

/** Send an Instagram DM or Facebook Messenger message using workspace-scoped encrypted credentials. */
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });
  if (req.method !== "POST") return json(req, { error: "POST required" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    getServiceKey()!,
    { auth: { persistSession: false } },
  );

  let internalCtx: InternalDispatchContext | null = null;
  let dispatchOpen = false;
  let providerStatus: number | null = null;

  try {
    const body = await req.json() as Record<string, any>;
    const { channel, recipient_id, message, media_url } = body;
    if (!channel || !recipient_id || !message || !body.workspace_id) {
      return json(req, { error: "channel, recipient_id, message, and workspace_id are required" }, 400);
    }
    if (!["instagram", "facebook"].includes(channel)) {
      return json(req, { error: "channel must be 'instagram' or 'facebook'" }, 400);
    }

    let actorUserId: string;
    let workspace_id: string;
    let ch: Record<string, any>;

    // ── Trusted internal orchestration route (AI replies, Messenger only) ────
    if (isInternalDispatchRequest(req)) {
      if (channel !== "facebook") {
        return json(req, { error: "Internal dispatch supports only facebook", code: "CHANNEL_UNSUPPORTED" }, 400);
      }
      const resolved = await resolveInternalDispatch(supabase, req, body, "facebook");
      if ("fail" in resolved) {
        return new Response(resolved.fail.body, {
          status: resolved.fail.status,
          headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
      internalCtx = resolved.context;
      actorUserId = internalCtx.actorUserId;
      workspace_id = internalCtx.workspaceId;
      ch = internalCtx.channel as Record<string, any>;

      const claim = await claimDispatch(supabase, internalCtx, "inbound-ai-reply");
      if (!claim.claimed) {
        return json(req, {
          ok: claim.status !== "failed",
          replayed: true,
          dispatch_status: claim.status,
          message_id: claim.providerMessageId,
        }, claim.status === "failed" ? 409 : 200);
      }
      dispatchOpen = true;
    } else {
      // ── User route (unchanged) ────────────────────────────────────────────
      const authHeader = req.headers.get("Authorization") ?? "";
      if (!authHeader.startsWith("Bearer ")) return json(req, { error: "Unauthorized" }, 401);
      const { data: { user }, error: authErr } = await supabase.auth.getUser(authHeader.slice(7));
      if (authErr || !user) return json(req, { error: "Unauthorized" }, 401);

      workspace_id = String(body.workspace_id);
      const [{ data: member }, { data: owned }] = await Promise.all([
        supabase.rpc("is_workspace_member", { _user_id: user.id, _workspace_id: workspace_id }),
        supabase.from("workspaces").select("id").eq("id", workspace_id).eq("owner_id", user.id).maybeSingle(),
      ]);
      if (!member && !owned) return json(req, { error: "Forbidden: not a workspace member" }, 403);

      const { data: channels, error: channelError } = await supabase
        .from("channels")
        .select("id,settings,credentials_encrypted,workspace_id,connection_status,is_enabled")
        .eq("workspace_id", workspace_id)
        .eq("channel_type", channel)
        .eq("is_enabled", true)
        .eq("connection_status", "connected")
        .limit(1);
      if (channelError) throw channelError;

      const found = channels?.[0];
      if (!found) return json(req, { error: `${channel} is not connected in this workspace` }, 400);
      actorUserId = user.id;
      ch = found as Record<string, any>;
    }

    const settings = asRecord(ch.settings);
    const encrypted = asRecord(ch.credentials_encrypted);
    const storedToken = encrypted.page_access_token || encrypted.access_token || settings.page_access_token || settings.access_token;
    if (!storedToken || typeof storedToken !== "string") {
      // Nothing reached the provider: release the claim (treated like a 4xx).
      if (internalCtx && dispatchOpen) {
        await finalizeFailedDispatch(supabase, internalCtx, 400, "credentials_missing");
        dispatchOpen = false;
      }
      return json(req, { error: `${channel} credentials are not configured` }, 400);
    }

    const accessToken = await decryptIfNeeded(storedToken);
    const pageId = settings.page_id ? String(settings.page_id) : null;

    const textMessage: Record<string, unknown> = { text: message };
    const replies = quickReplies(body.quick_replies);
    if (replies.length) textMessage.quick_replies = replies;

    const messagePayload: Record<string, unknown> = {
      recipient: { id: recipient_id },
      message: media_url
        ? { attachment: { type: "image", payload: { url: media_url, is_reusable: true } } }
        : textMessage,
    };
    // An AI reply answers the customer's own message, inside the 24-hour window.
    if (internalCtx) messagePayload.messaging_type = "RESPONSE";

    const graphVersion = Deno.env.get("META_GRAPH_VERSION") || "v23.0";
    const endpointId = channel === "facebook" ? (pageId || "me") : "me";
    const apiUrl = `https://graph.facebook.com/${graphVersion}/${endpointId}/messages`;
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(messagePayload),
    });

    providerStatus = res.status;
    const data = await res.json().catch(() => ({})) as Record<string, any>;
    if (!res.ok) {
      console.error(`[SEND-META] ${channel} request failed`, { status: res.status, code: data?.error?.code });
      if (internalCtx && dispatchOpen) {
        await finalizeFailedDispatch(supabase, internalCtx, providerStatus, "send_failed");
        dispatchOpen = false;
      }
      return json(req, { error: data?.error?.message || `${channel} API error` }, 502);
    }

    const providerMessageId = data.message_id || data.id || null;
    if (internalCtx) {
      await settleDispatch(supabase, internalCtx.dispatchId, "sent", providerMessageId ?? null);
      dispatchOpen = false;
    }

    const { data: threadId } = await supabase.rpc("upsert_conversation_thread", {
      _user_id: actorUserId,
      _workspace_id: workspace_id,
      _channel_type: channel,
      _contact_identifier: recipient_id,
      _contact_name: recipient_id,
      _message_preview: message,
      _direction: "outbound",
    });

    const outboundMetadata: Record<string, unknown> = {};
    if (internalCtx) {
      outboundMetadata.ai_reply_job_id = body.ai_reply_job_id ?? null;
      outboundMetadata.in_reply_to_inbox_message_id = internalCtx.inboxMessageId;
      outboundMetadata.dispatch_id = internalCtx.dispatchId;
      if (body.consent_question === true) outboundMetadata.consent_question = true;
    }

    const { data: inboxMsg, error: insertError } = await supabase.from("inbox_messages").insert({
      user_id: actorUserId,
      workspace_id,
      channel_id: ch.id,
      channel_type: channel,
      source_name: channel === "instagram" ? "Instagram" : "Facebook Messenger",
      sender_name: internalCtx ? "Pulse AI" : "You",
      sender_identifier: pageId || "me",
      message_content: message,
      message_timestamp: new Date().toISOString(),
      is_unread: false,
      status: "sent",
      direction: "outbound",
      delivery_status: "sent",
      provider_message_id: providerMessageId,
      thread_id: threadId || null,
      ...(internalCtx ? { metadata: outboundMetadata } : {}),
    } as any).select("id").single();
    if (insertError) console.error("[SEND-META] message audit insert failed", insertError.message);

    return json(req, { ok: true, message_id: providerMessageId, workspace_id, inbox_message_id: inboxMsg?.id ?? null });
  } catch (error) {
    if (internalCtx && dispatchOpen) {
      await finalizeFailedDispatch(supabase, internalCtx, providerStatus, "send_failed");
    }
    console.error("[SEND-META]", error);
    return json(req, { error: error instanceof Error ? error.message : "Unknown error" }, 500);
  }
});
