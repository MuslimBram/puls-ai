/**
 * _shared/webchat-channel-validator.ts
 *
 * Pure, side-effect-free validation logic for the webchat-proxy endpoint.
 * Extracted so it can be unit-tested without a Deno runtime.
 */

export type WebchatPublicInput = {
  visitor_name?: unknown;
  visitor_email?: unknown;
  message?: unknown;
  page_url?: unknown;
  channel_id?: unknown;
  event_id?: unknown;
  kind?: unknown;
  visitor_key?: unknown;
  contact_consent?: unknown;
  page_title?: unknown;
  // Deliberately reject these — they must never come from the browser
  user_id?: unknown;
  workspace_id?: unknown;
};

export type WebchatInputValidation =
  | {
      ok: true;
      channel_id: string;
      message: string;
      event_id: string;
      visitor_name?: string;
      visitor_email?: string;
      page_url?: string;
      visitor_key?: string;
      contact_consent: boolean;
    }
  | { ok: false; status: number; error: string };

export type WebchatEventValidation =
  | {
      ok: true;
      kind: "page_view";
      channel_id: string;
      event_id: string;
      visitor_key: string;
      page_url?: string;
      page_title?: string;
    }
  | { ok: false; status: number; error: string };

const EVENT_ID_PATTERN = /^[A-Za-z0-9:_-]+$/;
// The widget only creates a visitor key after the visitor accepted the banner.
const VISITOR_KEY_PATTERN = /^v:[A-Za-z0-9-]{8,64}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readVisitorKey(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const key = value.trim();
  return VISITOR_KEY_PATTERN.test(key) ? key : undefined;
}

function readEventId(value: unknown): { ok: true; event_id: string } | { ok: false; status: number; error: string } {
  const event_id = typeof value === "string" ? value.trim() : "";
  if (!event_id) return { ok: false, status: 400, error: "event_id is required" };
  if (event_id.length < 8 || event_id.length > 200 || !EVENT_ID_PATTERN.test(event_id)) {
    return { ok: false, status: 400, error: "invalid event_id" };
  }
  return { ok: true, event_id };
}

/**
 * A page view from a visitor who accepted tracking in the widget banner.
 * No visitor key means no consent, and the event is refused.
 */
export function validatePublicWebchatEvent(body: WebchatPublicInput): WebchatEventValidation {
  if (body.user_id !== undefined || body.workspace_id !== undefined) {
    return { ok: false, status: 400, error: "Invalid request parameters" };
  }
  if (body.kind !== "page_view") return { ok: false, status: 400, error: "unsupported kind" };

  const channel_id = typeof body.channel_id === "string" ? body.channel_id.trim() : "";
  if (!channel_id) return { ok: false, status: 400, error: "channel_id is required" };

  const eventId = readEventId(body.event_id);
  if (!eventId.ok) return eventId;

  const visitor_key = readVisitorKey(body.visitor_key);
  if (!visitor_key) return { ok: false, status: 400, error: "visitor_key is required" };

  const page_url = typeof body.page_url === "string" ? body.page_url.trim().slice(0, 2048) || undefined : undefined;
  const page_title = typeof body.page_title === "string" ? body.page_title.trim().slice(0, 300) || undefined : undefined;

  return { ok: true, kind: "page_view", channel_id, event_id: eventId.event_id, visitor_key, page_url, page_title };
}

export function validatePublicWebchatInput(body: WebchatPublicInput): WebchatInputValidation {
  // user_id and workspace_id must never be trusted from the browser
  if (body.user_id !== undefined || body.workspace_id !== undefined) {
    return { ok: false, status: 400, error: "Invalid request parameters" };
  }

  const channel_id = typeof body.channel_id === "string" ? body.channel_id.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!channel_id || !message) {
    return { ok: false, status: 400, error: "channel_id and message are required" };
  }

  if (message.length > 5000) {
    return { ok: false, status: 400, error: "Message too long" };
  }

  // A caller-generated event id is mandatory so transport retries reuse the
  // same idempotency identity instead of creating a second Inbox message.
  const event_id = typeof body.event_id === "string" ? body.event_id.trim() : "";
  if (!event_id) {
    return { ok: false, status: 400, error: "event_id is required" };
  }
  if (event_id.length < 8 || event_id.length > 200 || !EVENT_ID_PATTERN.test(event_id)) {
    return { ok: false, status: 400, error: "invalid event_id" };
  }

  const visitor_name = typeof body.visitor_name === "string" ? body.visitor_name.trim().slice(0, 200) || undefined : undefined;
  const visitor_email = typeof body.visitor_email === "string" ? body.visitor_email.trim().slice(0, 320) || undefined : undefined;
  const page_url = typeof body.page_url === "string" ? body.page_url.trim().slice(0, 2048) || undefined : undefined;
  const visitor_key = readVisitorKey(body.visitor_key);
  // Consent to be written to later only counts with a valid email to write to.
  const contact_consent = body.contact_consent === true && !!visitor_email && EMAIL_PATTERN.test(visitor_email);

  return { ok: true, channel_id, message, event_id, visitor_name, visitor_email, page_url, visitor_key, contact_consent };
}

export type WebchatChannelRow = {
  id: string;
  user_id: string | null;
  workspace_id: string | null;
  channel_type: string;
  is_enabled: boolean;
};

export type WebchatChannelValidation =
  | { ok: true; channel: WebchatChannelRow & { workspace_id: string; user_id: string } }
  | { ok: false; status: number; error: string };

export function validateWebchatChannel(
  rows: WebchatChannelRow[] | null,
  requestedChannelId: string,
): WebchatChannelValidation {
  if (!rows || rows.length === 0) {
    return { ok: false, status: 403, error: "Invalid channel" };
  }
  if (rows.length > 1) {
    return { ok: false, status: 403, error: "Ambiguous channel mapping" };
  }

  const ch = rows[0];

  if (ch.id !== requestedChannelId) {
    return { ok: false, status: 403, error: "Invalid channel" };
  }
  if (ch.channel_type !== "website_chat") {
    return { ok: false, status: 403, error: "Invalid channel" };
  }
  if (!ch.is_enabled) {
    return { ok: false, status: 403, error: "Channel disabled" };
  }
  if (!ch.workspace_id) {
    return { ok: false, status: 403, error: "Channel configuration error" };
  }
  if (!ch.user_id) {
    return { ok: false, status: 403, error: "Channel configuration error" };
  }

  return {
    ok: true,
    channel: { ...ch, workspace_id: ch.workspace_id, user_id: ch.user_id },
  };
}
