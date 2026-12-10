// supabase/functions/_shared/internal-dispatch.ts
// ============================================================================
// Trusted internal outbound route for server-side orchestration.
//
// The send-* functions were user-JWT-only, which meant no cron job, trigger,
// webhook or service-role function could ever send a message. This module adds
// a second, narrower door for trusted internal callers WITHOUT widening the
// user-facing one.
//
// Invariants enforced here, not at the caller:
//   * server-to-server authentication (INTERNAL_WEBHOOK_SECRET, constant-time)
//   * workspace_id and channel_id are mandatory and must agree with each other
//   * the channel must be enabled and of the expected channel_type
//   * the acting user identity is read from the channel row, never from body
//   * credentials are never accepted from the caller
//   * every dispatch is claimed before the provider call (replay protection)
//     and settled afterwards (audit trail)
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";

export type InternalDispatchFail = { status: number; body: string };

export type InternalDispatchContext = {
  workspaceId: string;
  channelId: string;
  channelType: string;
  actorUserId: string;
  inboxMessageId: string | null;
  dispatchId: string;
  channel: Record<string, unknown>;
};

/** Fields a caller must never be able to supply on the internal route. */
const FORBIDDEN_BODY_FIELDS = [
  "access_token",
  "bot_token",
  "credentials",
  "credentials_encrypted",
  "smtp_password",
  "smtp_user",
  "smtp_host",
  "settings",
  "user_id",
  "actor_user_id",
];

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * True when the request is *claiming* to be an internal dispatch. Used to pick
 * the auth branch before any user-JWT work happens; it is not itself a grant.
 */
export function isInternalDispatchRequest(req: Request): boolean {
  return Boolean(req.headers.get("x-internal-secret"));
}

function fail(status: number, code: string, message: string): InternalDispatchFail {
  return { status, body: JSON.stringify({ error: message, code }) };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type InternalEnvelope = {
  workspaceId: string;
  dispatchId: string;
  inboxMessageId: string | null;
};

/**
 * Shared front half of every internal dispatch: prove the caller is the server,
 * reject caller-supplied identity/credentials, and validate the envelope.
 */
export function authenticateInternalDispatch(
  req: Request,
  body: Record<string, unknown>,
): { fail: InternalDispatchFail } | { envelope: InternalEnvelope } {
  const configured = Deno.env.get("INTERNAL_WEBHOOK_SECRET") ?? "";
  if (!configured) {
    return { fail: fail(503, "INTERNAL_SECRET_NOT_CONFIGURED", "Internal dispatch is not configured") };
  }
  const supplied = req.headers.get("x-internal-secret") ?? "";
  if (!supplied || !timingSafeEqual(supplied, configured)) {
    return { fail: fail(403, "INTERNAL_FORBIDDEN", "Forbidden") };
  }

  for (const field of FORBIDDEN_BODY_FIELDS) {
    if (field in body) {
      return {
        fail: fail(400, "CALLER_SUPPLIED_FIELD_REJECTED",
          `Internal dispatch must not supply '${field}'; it is resolved server-side`),
      };
    }
  }

  const workspaceId = typeof body.workspace_id === "string" ? body.workspace_id : "";
  const dispatchId = typeof body.dispatch_id === "string" ? body.dispatch_id : "";
  const inboxMessageId = typeof body.inbox_message_id === "string" ? body.inbox_message_id : null;

  if (!UUID_RE.test(workspaceId)) {
    return { fail: fail(400, "WORKSPACE_REQUIRED", "workspace_id is required") };
  }
  if (!UUID_RE.test(dispatchId)) {
    return { fail: fail(400, "DISPATCH_ID_REQUIRED", "dispatch_id is required on the internal route") };
  }
  if (inboxMessageId !== null && !UUID_RE.test(inboxMessageId)) {
    return { fail: fail(400, "INVALID_INBOX_MESSAGE_ID", "inbox_message_id must be a uuid") };
  }

  return { envelope: { workspaceId, dispatchId, inboxMessageId } };
}

/**
 * Authenticate and fully resolve an internal dispatch against `channels`.
 *
 * Returns either a failure to return verbatim, or a context whose every field
 * was derived server-side.
 */
export async function resolveInternalDispatch(
  supabase: SupabaseClient,
  req: Request,
  body: Record<string, unknown>,
  expectedChannelType: string,
): Promise<{ fail: InternalDispatchFail } | { context: InternalDispatchContext }> {
  const authed = authenticateInternalDispatch(req, body);
  if ("fail" in authed) return authed;
  const { workspaceId, dispatchId, inboxMessageId } = authed.envelope;

  const channelId = typeof body.channel_id === "string" ? body.channel_id : "";
  if (!UUID_RE.test(channelId)) {
    return { fail: fail(400, "CHANNEL_REQUIRED", "channel_id is required on the internal route") };
  }

  const { data: channel, error } = await supabase
    .from("channels")
    .select("id, user_id, workspace_id, channel_type, is_enabled, settings, credentials_encrypted")
    .eq("id", channelId)
    .maybeSingle();

  if (error) {
    return { fail: fail(500, "CHANNEL_LOOKUP_FAILED", "Channel lookup failed") };
  }
  // Same response for "missing" and "belongs to another workspace" so the
  // internal route cannot be used to probe channel ids across tenants.
  if (!channel || channel.workspace_id !== workspaceId) {
    return { fail: fail(404, "CHANNEL_NOT_FOUND", "Channel not found in this workspace") };
  }
  if (channel.channel_type !== expectedChannelType) {
    return { fail: fail(400, "CHANNEL_TYPE_MISMATCH", "Channel is not of the expected type") };
  }
  if (channel.is_enabled !== true) {
    return { fail: fail(409, "CHANNEL_DISABLED", "Channel is disabled") };
  }
  if (!channel.user_id) {
    return { fail: fail(409, "CHANNEL_HAS_NO_OWNER", "Channel has no owning user") };
  }

  if (inboxMessageId) {
    const { data: inboundRow } = await supabase
      .from("inbox_messages")
      .select("id, workspace_id")
      .eq("id", inboxMessageId)
      .maybeSingle();
    if (!inboundRow || inboundRow.workspace_id !== workspaceId) {
      return { fail: fail(404, "INBOX_MESSAGE_NOT_FOUND", "inbox_message_id not found in this workspace") };
    }
  }

  return {
    context: {
      workspaceId,
      channelId,
      channelType: expectedChannelType,
      actorUserId: String(channel.user_id),
      inboxMessageId,
      dispatchId,
      channel: channel as Record<string, unknown>,
    },
  };
}

export type InternalAdapterContext = {
  workspaceId: string;
  dispatchId: string;
  inboxMessageId: string | null;
  adapter: Record<string, unknown>;
};

/**
 * Internal dispatch against `custom_channel_adapters`, which has no `channels`
 * row. The adapter is looked up by (adapter_key, workspace_id) so an adapter
 * belonging to another tenant can never be selected.
 */
export async function resolveInternalAdapterDispatch(
  supabase: SupabaseClient,
  req: Request,
  body: Record<string, unknown>,
): Promise<{ fail: InternalDispatchFail } | { context: InternalAdapterContext }> {
  const authed = authenticateInternalDispatch(req, body);
  if ("fail" in authed) return authed;
  const { workspaceId, dispatchId, inboxMessageId } = authed.envelope;

  const adapterKey = typeof body.adapter_key === "string" ? body.adapter_key.trim() : "";
  if (!adapterKey) {
    return { fail: fail(400, "ADAPTER_REQUIRED", "adapter_key is required") };
  }

  const { data: adapter, error } = await supabase
    .from("custom_channel_adapters")
    .select("*")
    .eq("adapter_key", adapterKey)
    .eq("workspace_id", workspaceId)
    .eq("is_active", true)
    .maybeSingle();

  if (error) return { fail: fail(500, "ADAPTER_LOOKUP_FAILED", "Adapter lookup failed") };
  if (!adapter) return { fail: fail(404, "ADAPTER_NOT_FOUND", "Adapter not found or inactive in this workspace") };

  return {
    context: { workspaceId, dispatchId, inboxMessageId, adapter: adapter as Record<string, unknown> },
  };
}

export type DispatchClaim =
  | { claimed: true }
  | { claimed: false; status: string; providerMessageId: string | null };

/** Claim BEFORE the provider call so a replay is refused even if the first
 * attempt died after the provider accepted the message. */
export async function claimDispatch(
  supabase: SupabaseClient,
  ctx: InternalDispatchContext,
  actor: string,
): Promise<DispatchClaim> {
  const { data, error } = await supabase.rpc("claim_outbound_dispatch", {
    _dispatch_id: ctx.dispatchId,
    _workspace_id: ctx.workspaceId,
    _channel_id: ctx.channelId,
    _channel_type: ctx.channelType,
    _inbox_message_id: ctx.inboxMessageId,
    _actor: actor,
  });
  if (error) throw error;
  const row = (data ?? {}) as Record<string, unknown>;
  if (row.claimed === true) return { claimed: true };
  return {
    claimed: false,
    status: String(row.status ?? "unknown"),
    providerMessageId: row.provider_message_id ? String(row.provider_message_id) : null,
  };
}

export async function settleDispatch(
  supabase: SupabaseClient,
  dispatchId: string,
  status: "sent" | "failed",
  providerMessageId?: string | null,
  errorCode?: string | null,
): Promise<void> {
  const { error } = await supabase.rpc("settle_outbound_dispatch", {
    _dispatch_id: dispatchId,
    _status: status,
    _provider_message_id: providerMessageId ?? null,
    _error_code: errorCode ?? null,
  });
  if (error) console.error("[internal-dispatch] settle failed:", error.code ?? "unknown");
}

/** Release a claim that never reached the provider, so the job's own retry can. */
export async function releaseDispatch(
  supabase: SupabaseClient,
  dispatchId: string,
): Promise<void> {
  const { error } = await supabase.rpc("release_outbound_dispatch", { _dispatch_id: dispatchId });
  if (error) console.error("[internal-dispatch] release failed:", error.code ?? "unknown");
}

/**
 * Close out a dispatch that did not succeed.
 *
 * The distinction matters and is not cosmetic:
 *
 *   providerStatus 4xx  -> the provider definitively refused the message, so
 *                          nothing was delivered and the claim is released.
 *                          The job may retry; it will fail the same way and be
 *                          capped by max_attempts.
 *
 *   5xx / timeout / no  -> delivery is AMBIGUOUS. The message may well have
 *   status                 gone out. The claim is kept and marked failed so a
 *                          retry is refused rather than risking a duplicate
 *                          message to a real customer.
 */
export async function finalizeFailedDispatch(
  supabase: SupabaseClient,
  ctx: InternalDispatchContext,
  providerStatus: number | null,
  errorCode: string,
): Promise<void> {
  const definitelyNotDelivered =
    typeof providerStatus === "number" && providerStatus >= 400 && providerStatus < 500;

  if (definitelyNotDelivered) {
    await releaseDispatch(supabase, ctx.dispatchId);
    return;
  }
  await settleDispatch(supabase, ctx.dispatchId, "failed", null, errorCode);
}
