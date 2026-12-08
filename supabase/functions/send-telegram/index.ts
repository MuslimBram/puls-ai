import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { decryptIfNeeded } from "../_shared/token-utils.ts";
import { getServiceKey } from "../_shared/admin-client.ts";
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
    const body = await req.json() as Record<string, any>;
    const { chat_id, message, parse_mode, reply_to_message_id } = body;
    if (!chat_id || !message) throw new Error("'chat_id' and 'message' are required");

    let actorUserId: string;
    let workspaceId: string;
    let channel: Record<string, any>;

    // ── Trusted internal orchestration route ────────────────────────────────
    if (isInternalDispatchRequest(req)) {
      const resolved = await resolveInternalDispatch(supabase, req, body, "telegram");
      if ("fail" in resolved) {
        return new Response(resolved.fail.body, { status: resolved.fail.status, headers: jsonHeaders });
      }
      internalCtx = resolved.context;
      actorUserId = internalCtx.actorUserId;
      workspaceId = internalCtx.workspaceId;
      channel = internalCtx.channel;

      const claim = await claimDispatch(supabase, internalCtx, "inbound-ai-reply");
      if (!claim.claimed) {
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
      if (!authHeader) throw new Error("Missing authorization");
      const token = authHeader.replace("Bearer ", "");
      const { data: { user }, error: authErr } = await supabase.auth.getUser(token);
      if (authErr || !user) throw new Error("Unauthorized");

      const bodyWorkspaceId = typeof body.workspace_id === "string" ? body.workspace_id : "";
      if (!bodyWorkspaceId) throw new Error("'workspace_id' is required");

      const [{ data: member }, { data: owned }] = await Promise.all([
        supabase.rpc("is_workspace_member", { _user_id: user.id, _workspace_id: bodyWorkspaceId }),
        supabase.from("workspaces").select("id").eq("id", bodyWorkspaceId).eq("owner_id", user.id).maybeSingle(),
      ]);
      if (!member && !owned) throw new Error("Forbidden: not a workspace member");

      const { data: channels, error: channelError } = await supabase
        .from("channels")
        .select("id, workspace_id, credentials_encrypted")
        .eq("workspace_id", bodyWorkspaceId)
        .eq("channel_type", "telegram")
        .eq("is_enabled", true)
        .order("updated_at", { ascending: false })
        .limit(1);
      if (channelError) throw channelError;
      const found = channels?.[0];
      if (!found) throw new Error("No active Telegram channel. Reconnect Telegram in settings.");

      actorUserId = user.id;
      workspaceId = bodyWorkspaceId;
      channel = found as Record<string, any>;
    }

    const credentials = (channel.credentials_encrypted || {}) as Record<string, unknown>;
    const encryptedToken = typeof credentials.bot_token === "string" ? credentials.bot_token : "";
    const botToken = encryptedToken
      ? await decryptIfNeeded(encryptedToken)
      : (Deno.env.get("TELEGRAM_BOT_TOKEN") || "");
    if (!botToken) {
      throw new Error("Telegram bot token is not configured. Reconnect Telegram in settings.");
    }

    const tgPayload: Record<string, unknown> = { chat_id, text: message };
    if (parse_mode) tgPayload.parse_mode = parse_mode;
    if (reply_to_message_id) tgPayload.reply_to_message_id = reply_to_message_id;
    // Keyboard buttons send their own text ("Po" / "Jo") as a normal message.
    if (Array.isArray(body.reply_keyboard) && body.reply_keyboard.length) {
      tgPayload.reply_markup = {
        keyboard: body.reply_keyboard
          .filter((row: unknown) => Array.isArray(row))
          .map((row: unknown[]) => row.filter((t) => typeof t === "string").map((t) => ({ text: t }))),
        one_time_keyboard: true,
        resize_keyboard: true,
      };
    }

    const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tgPayload),
    });

    providerStatus = tgRes.status;
    const tgData = await tgRes.json().catch(() => ({})) as Record<string, any>;
    if (!tgRes.ok || !tgData.ok) {
      console.error("[SEND-TG] Telegram API error:", tgData);
      throw new Error(String(tgData.description || `Telegram API error [${tgRes.status}]`));
    }

    const providerMessageId = tgData.result?.message_id?.toString();
    if (internalCtx) {
      await settleDispatch(supabase, internalCtx.dispatchId, "sent", providerMessageId ?? null);
      dispatchOpen = false;
    }

    const { data: threadId } = await supabase.rpc("upsert_conversation_thread", {
      _user_id: actorUserId,
      _workspace_id: workspaceId,
      _channel_type: "telegram",
      _contact_identifier: chat_id.toString(),
      _contact_name: null,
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

    const { data: inboxMsg } = await supabase.from("inbox_messages").insert({
      user_id: actorUserId,
      workspace_id: workspaceId,
      channel_id: channel.id,
      channel_type: "telegram",
      source_name: "Telegram",
      sender_name: internalCtx ? "Pulse AI" : "You",
      sender_identifier: "bot",
      message_content: message,
      message_timestamp: new Date().toISOString(),
      is_unread: false,
      status: "sent",
      direction: "outbound",
      delivery_status: "delivered",
      provider_message_id: providerMessageId,
      thread_id: threadId || null,
      ...(internalCtx ? { metadata: outboundMetadata } : {}),
    } as any).select("id").single();

    return new Response(JSON.stringify({
      ok: true,
      message_id: providerMessageId,
      inbox_message_id: inboxMsg?.id ?? null,
    }), { headers: jsonHeaders });
  } catch (error) {
    if (internalCtx && dispatchOpen) {
      await finalizeFailedDispatch(supabase, internalCtx, providerStatus, "send_failed");
    }
    console.error("[SEND-TG] Error:", error);
    const message = error instanceof Error ? error.message : "Unknown";
    const status = message.startsWith("Forbidden") ? 403
      : message === "Unauthorized" || message === "Missing authorization" ? 401 : 500;
    return new Response(JSON.stringify({ error: message }), { status, headers: jsonHeaders });
  }
});
