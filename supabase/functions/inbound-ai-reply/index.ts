// supabase/functions/inbound-ai-reply/index.ts
// ============================================================================
// CANONICAL inbound AI reply orchestrator.
//
// One orchestrator for every channel. WhatsApp, Telegram, Email and website
// chat differ only in how the inbound message arrived and which send-* function
// carries the reply out; everything between is identical and lives here.
//
// Contract:
//   POST { mode: "drain", limit?: number }        <- pg_cron, x-cron-secret
//   POST { inbox_message_id: "<uuid>" }           <- targeted replay, x-cron-secret
//
// The caller supplies an inbox_message_id and nothing else that matters.
// workspace, user, channel, credentials, thread and recipient identity are all
// read from the database. Nothing about the destination is trusted from the
// request body.
// ============================================================================

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { roleCharter } from "../_shared/ai-roles.ts";

import { requireCronAuth } from "../_shared/cron-auth.ts";
import { getServiceKey } from "../_shared/admin-client.ts";
import { callAIRouterDetailed } from "../_shared/ai-router-helper.ts";
import { createLead, findLeadByContact } from "../_shared/leads.ts";

const MAX_HISTORY_MESSAGES = 10;
const MAX_REPLY_TOKENS = 400;
const MAX_INBOUND_CHARS = 4000;
const DEFAULT_DRAIN_LIMIT = 5;

const SUPPORTED_CHANNELS = new Set(["whatsapp", "telegram", "email", "website_chat", "facebook", "instagram"]);

// ── AI consent (WhatsApp, Telegram, Messenger) ──────────────────────────────
// The first AI reply to a contact carries the question below with Po/Jo
// buttons. The answer is stored per channel in contact_consent. "STOP" opts
// out at any time; "Po"/"Jo" count only as the answer to that question.
const CONSENT_CHANNELS = new Set(["whatsapp", "telegram", "facebook"]);
const CONSENT_QUESTION = "T'ju ndihmojnë, AI?";

type ConsentAnswer = "yes" | "no" | "stop";

function consentAnswer(text: string): ConsentAnswer | null {
  const t = text.trim().toLowerCase().replace(/[.!]+$/, "");
  if (t === "po") return "yes";
  if (t === "jo") return "no";
  if (t === "stop") return "stop";
  return null;
}

type Job = {
  id: string;
  inbox_message_id: string;
  workspace_id: string;
  user_id: string | null;
  channel_id: string | null;
  channel_type: string;
  thread_id: string | null;
  attempts: number;
  max_attempts: number;
  dispatch_id: string;
};

type InboxMessage = {
  id: string;
  workspace_id: string;
  user_id: string | null;
  channel_id: string | null;
  channel_type: string;
  thread_id: string | null;
  direction: string | null;
  sender_name: string | null;
  sender_identifier: string | null;
  message_content: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

// ── Outcome plumbing ────────────────────────────────────────────────────────
// `retry` is distinct from `failed`: the RPC decides which one a retry becomes
// based on attempts vs max_attempts. A transient provider or network fault must
// never be recorded as a permanent failure on its first occurrence.
type Outcome =
  | { kind: "succeeded"; usageRequestId: string | null; outboundInboxMessageId: string | null; providerMessageId: string | null }
  | { kind: "skipped"; reason: string }
  | { kind: "retry"; error: string; usageRequestId?: string | null };

async function completeJob(sb: SupabaseClient, job: Job, outcome: Outcome): Promise<void> {
  const params: Record<string, unknown> = {
    _job_id: job.id,
    _status: outcome.kind,
    _skip_reason: null,
    _last_error: null,
    _ai_usage_request_id: null,
    _outbound_inbox_message_id: null,
    _provider_message_id: null,
  };

  if (outcome.kind === "skipped") {
    params._skip_reason = outcome.reason;
  } else if (outcome.kind === "retry") {
    params._last_error = outcome.error;
    params._ai_usage_request_id = outcome.usageRequestId ?? null;
  } else {
    params._ai_usage_request_id = outcome.usageRequestId;
    params._outbound_inbox_message_id = outcome.outboundInboxMessageId;
    params._provider_message_id = outcome.providerMessageId;
  }

  const { error } = await sb.rpc("ai_reply_complete_job", params);
  if (error) console.error("[inbound-ai-reply] complete failed:", job.id, error.code ?? "unknown");
  else if (outcome.kind === "retry") await escalateIfExhausted(sb, job, outcome.error);
}

// When the RPC has just turned a retry into a permanent failure (attempts used
// up), the customer is left without a reply and nobody would know. Record it in
// dead_letter_queue and tell the workspace owner. The row uses status 'failed',
// which dead-letter-retry never picks up (it only reads 'pending'), so this
// cannot re-enqueue anything. The customer's text is not copied anywhere.
async function escalateIfExhausted(sb: SupabaseClient, job: Job, error: string): Promise<void> {
  try {
    const { data } = await sb.from("ai_reply_jobs").select("status").eq("id", job.id).maybeSingle();
    if ((data as { status?: string } | null)?.status !== "failed") return;

    const now = new Date().toISOString();
    const { error: dlqError } = await sb.from("dead_letter_queue").insert({
      job_type: "ai_reply",
      original_queue: "ai_reply_jobs",
      payload: {
        ai_reply_job_id: job.id,
        inbox_message_id: job.inbox_message_id,
        channel_type: job.channel_type,
        thread_id: job.thread_id,
      },
      error_message: error.slice(0, 400),
      retry_count: job.max_attempts,
      max_retries: job.max_attempts,
      failed_at: now,
      status: "failed",
      escalated: true,
      escalated_at: now,
    } as never);
    if (dlqError) console.error("[inbound-ai-reply] dlq insert failed:", job.id, dlqError.code ?? "unknown");

    if (job.user_id) {
      const { error: notifError } = await sb.from("business_notifications").insert({
        user_id: job.user_id,
        workspace_id: job.workspace_id,
        notification_type: "system",
        category: "alert",
        title: "AI nuk iu përgjigj një klienti",
        message: `AI nuk arriti t'i përgjigjet një mesazhi në ${job.channel_type} pas ${job.max_attempts} tentativash. Hape Inbox-in dhe përgjigju vetë.`,
        metadata: { ai_reply_job_id: job.id, inbox_message_id: job.inbox_message_id, channel_type: job.channel_type },
        action_url: "/inbox",
      } as never);
      if (notifError) console.error("[inbound-ai-reply] notify failed:", job.id, notifError.code ?? "unknown");
    }
  } catch (e) {
    console.error("[inbound-ai-reply] escalate threw:", job.id, e instanceof Error ? e.message : "unknown");
  }
}

// ── Recipient resolution ────────────────────────────────────────────────────
// Every value here comes from the stored inbound row, never from a caller.
function resolveRecipient(msg: InboxMessage): { ok: true; to: string } | { ok: false; reason: string } {
  const meta = (msg.metadata ?? {}) as Record<string, unknown>;
  const identifier = (msg.sender_identifier ?? "").trim();

  if (msg.channel_type === "telegram") {
    const chatId = meta.chat_id;
    if (chatId !== undefined && chatId !== null && String(chatId).trim()) {
      return { ok: true, to: String(chatId).trim() };
    }
    // sender_identifier is stored as `telegram:<user id>`; for private chats the
    // chat id equals the user id, so this is a correct fallback, but only then.
    if (identifier.startsWith("telegram:")) {
      const raw = identifier.slice("telegram:".length);
      if (raw) return { ok: true, to: raw };
    }
    return { ok: false, reason: "telegram_chat_id_missing" };
  }

  if (msg.channel_type === "whatsapp") {
    const waId = typeof meta.wa_id === "string" ? meta.wa_id.trim() : "";
    const to = waId || identifier;
    if (!to) return { ok: false, reason: "whatsapp_recipient_missing" };
    return { ok: true, to };
  }

  if (msg.channel_type === "facebook" || msg.channel_type === "instagram") {
    // Messenger / Instagram: the scoped id of the sender, stored by meta-webhook.
    const psid = typeof meta.sender_id === "string" ? meta.sender_id.trim() : "";
    const to = psid || identifier;
    if (!to) return { ok: false, reason: "messenger_recipient_missing" };
    return { ok: true, to };
  }

  if (msg.channel_type === "email") {
    if (!identifier.includes("@")) return { ok: false, reason: "email_recipient_missing" };
    return { ok: true, to: identifier };
  }

  if (msg.channel_type === "website_chat") {
    // No outbound transport: the reply is delivered by storing it on the thread,
    // which is what the web widget reads.
    return { ok: true, to: identifier || "visitor" };
  }

  return { ok: false, reason: "channel_type_unsupported" };
}

// ── Business data ───────────────────────────────────────────────────────────
const MAX_CATALOG_ITEMS = 30;
const MAX_FACT_ITEMS = 25;

function stockLabel(data: Record<string, unknown>): string {
  const qty = data.stock_quantity ?? data.stock;
  if (typeof qty === "number") return qty > 0 ? `in stock: ${qty}` : "out of stock";
  const status = typeof data.stock_status === "string" ? data.stock_status : "";
  if (status === "instock") return "in stock";
  if (status === "outofstock") return "out of stock";
  return status ? `stock: ${status}` : "";
}

// Facts about this business that are not products: contacts, links, history,
// location, how it works, goals. Always filtered by workspace_id, so one
// business never sees another business's facts.
async function loadBusinessFacts(sb: SupabaseClient, workspaceId: string): Promise<string[]> {
  const { data, error } = await sb
    .from("business_knowledge_items")
    .select("item_type, title, summary, canonical_url")
    .eq("workspace_id", workspaceId)
    .eq("is_current", true)
    .in("item_type", ["business_identity", "business_fact", "contact", "link"])
    .order("confidence", { ascending: false })
    .limit(MAX_FACT_ITEMS);
  if (error || !data) return [];
  return data.map((row) => {
    const summary = String(row.summary ?? "").replace(/\s+/g, " ").slice(0, 240);
    const url = row.canonical_url ? ` (${row.canonical_url})` : "";
    return `- [${row.item_type}] ${row.title ?? "untitled"}${summary ? ` — ${summary}` : ""}${url}`;
  });
}

async function loadCatalog(sb: SupabaseClient, workspaceId: string): Promise<string[]> {
  const { data, error } = await sb
    .from("business_knowledge_items")
    .select("item_type, title, summary, structured_data, canonical_url")
    .eq("workspace_id", workspaceId)
    .eq("is_current", true)
    .in("item_type", ["product", "service", "faq"])
    .order("confidence", { ascending: false })
    .limit(MAX_CATALOG_ITEMS);
  if (error || !data) return [];
  return data.map((row) => {
    const d = (row.structured_data ?? {}) as Record<string, unknown>;
    const facts = [
      d.price !== undefined && d.price !== null && d.price !== "" ? `price: ${d.price}${d.currency ? ` ${d.currency}` : ""}` : "",
      row.item_type === "product" ? stockLabel(d) : "",
      row.canonical_url ? String(row.canonical_url) : "",
    ].filter(Boolean).join("; ");
    const summary = String(row.summary ?? "").replace(/\s+/g, " ").slice(0, 200);
    return `- [${row.item_type}] ${row.title ?? "untitled"}${summary ? ` — ${summary}` : ""}${facts ? ` (${facts})` : ""}`;
  });
}

async function loadVisitorContext(sb: SupabaseClient, workspaceId: string, msg: InboxMessage): Promise<string[]> {
  const meta = (msg.metadata ?? {}) as Record<string, unknown>;
  const keys = [meta.visitor_key, msg.sender_identifier]
    .filter((k): k is string => typeof k === "string" && k.trim().length > 0);
  if (keys.length === 0) return [];

  const { data: profile } = await sb
    .from("visitor_profiles")
    .select("id, classification, total_visits, total_pages_viewed, total_conversations, first_seen_at, last_visit_at, tags")
    .eq("workspace_id", workspaceId)
    .in("visitor_identifier", keys)
    .order("last_visit_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!profile) return [];

  const out = [
    `- Stage: ${profile.classification ?? "unknown"}; visits: ${profile.total_visits ?? 0}; pages viewed: ${profile.total_pages_viewed ?? 0}; conversations: ${profile.total_conversations ?? 0}.`,
  ];
  if (profile.first_seen_at) out.push(`- First seen: ${String(profile.first_seen_at).slice(0, 10)}.`);
  if (Array.isArray(profile.tags) && profile.tags.length) out.push(`- Tags: ${profile.tags.slice(0, 8).join(", ")}.`);

  const { data: events } = await sb
    .from("visitor_events")
    .select("event_type, event_title")
    .eq("workspace_id", workspaceId)
    .eq("visitor_id", profile.id)
    .eq("event_type", "page_view")
    .order("created_at", { ascending: false })
    .limit(10);
  const titles = [...new Set((events ?? []).map((e) => String(e.event_title ?? "").trim()).filter(Boolean))].slice(0, 6);
  if (titles.length) out.push(`- Recently looked at: ${titles.map((t) => t.slice(0, 80)).join(" | ")}.`);
  return out;
}

// ── Public comments (Facebook / Instagram) ─────────────────────────
type CommentMode = "public" | "dm" | "both";

/** The comment a message came from, with the mode the business chose; null for a normal message. */
function commentOf(msg: InboxMessage): { comment_id: string; post_id: string; mode: CommentMode } | null {
  const meta = (msg.metadata ?? {}) as Record<string, unknown>;
  if (meta.kind !== "comment" || typeof meta.comment_id !== "string" || !meta.comment_id) return null;
  const mode = (meta.__mode as CommentMode | undefined) ?? "dm";
  return { comment_id: meta.comment_id, post_id: typeof meta.post_id === "string" ? meta.post_id : "", mode };
}

/**
 * What the business allowed for comments: "off" (default), "public", "dm" or "both",
 * set in ai_agent_configs.enabled_agents.comment_replies. Off means no comment is answered.
 */
async function commentModeFor(sb: SupabaseClient, workspaceId: string): Promise<"off" | CommentMode> {
  const { data } = await sb.from("ai_agent_configs").select("enabled_agents").eq("workspace_id", workspaceId).maybeSingle();
  const agents = ((data as { enabled_agents?: unknown } | null)?.enabled_agents ?? {}) as Record<string, unknown>;
  const v = agents.comment_replies;
  return v === "public" || v === "dm" || v === "both" ? v : "off";
}

/** Split the model's JSON answer into the public and private texts; plain text becomes the private one. */
function parseCommentReply(raw: string, mode: CommentMode): { publicText: string; dmText: string } {
  const cleaned = raw.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    const o = JSON.parse(cleaned) as Record<string, unknown>;
    const publicText = typeof o.public === "string" ? o.public.trim() : "";
    const dmText = typeof o.dm === "string" ? o.dm.trim() : "";
    if (publicText || dmText) return { publicText, dmText };
  } catch {
    // fall through: the model answered in plain text
  }
  return mode === "public" ? { publicText: cleaned, dmText: "" } : { publicText: "", dmText: cleaned };
}

// ── Prompt assembly ─────────────────────────────────────────────────────────
async function buildPrompt(
  sb: SupabaseClient,
  job: Job,
  msg: InboxMessage,
): Promise<{ system: string; messages: Array<{ role: string; content: string }> }> {
  const [{ data: agent }, { data: business }] = await Promise.all([
    sb.from("ai_agent_configs")
      .select("agent_name, agent_tone, language, custom_instructions, business_description, business_hours")
      .eq("workspace_id", job.workspace_id)
      .maybeSingle(),
    sb.from("business_profiles")
      .select("business_name, industry, main_services, short_description, target_audience, ai_tone, language, mission_values, maps_url, contact_email, social_links")
      .eq("workspace_id", job.workspace_id)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);

  const lines = [
    roleCharter("business_ai"),
    `You are ${agent?.agent_name ?? "the assistant"} replying on behalf of a business.`,
    `Channel: ${msg.channel_type}. Customer: ${msg.sender_name ?? "customer"}.`,
    `Tone: ${agent?.agent_tone ?? business?.ai_tone ?? "professional and friendly"}.`,
    `Reply in the same language the customer wrote in${agent?.language ? ` (default ${agent.language})` : ""}.`,
  ];

  if (business?.business_name) lines.push(`Business: ${business.business_name}`);
  if (business?.industry) lines.push(`Industry: ${business.industry}`);
  if (business?.main_services) lines.push(`Services: ${business.main_services}`);
  if (business?.short_description) lines.push(`About: ${business.short_description}`);
  if (business?.target_audience) lines.push(`Audience: ${business.target_audience}`);
  if (business?.mission_values) lines.push(`Mission and values: ${business.mission_values}`);
  if (business?.maps_url) lines.push(`Location: ${business.maps_url}`);
  if (business?.contact_email) lines.push(`Contact email: ${business.contact_email}`);
  if (business?.social_links && typeof business.social_links === "object") {
    const links = Object.entries(business.social_links as Record<string, unknown>)
      .filter(([, v]) => typeof v === "string" && v)
      .map(([k, v]) => `${k}: ${v}`);
    if (links.length > 0) lines.push(`Social links: ${links.join("; ")}`);
  }
  if (agent?.business_description) lines.push(`Description: ${agent.business_description}`);
  if (agent?.business_hours) lines.push(`Business hours: ${JSON.stringify(agent.business_hours)}`);
  if (agent?.custom_instructions) lines.push(`\nSPECIAL INSTRUCTIONS:\n${agent.custom_instructions}`);

  // This business's own catalog: products (with stock), services and FAQs.
  const catalog = await loadCatalog(sb, job.workspace_id);
  if (catalog.length > 0) lines.push("", "CATALOG (this business only):", ...catalog);

  // Contacts, links, history, location and how this business works.
  const facts = await loadBusinessFacts(sb, job.workspace_id);
  if (facts.length > 0) lines.push("", "ABOUT THIS BUSINESS (facts, this business only):", ...facts);

  // What this visitor did before, so the reply fits them.
  const visitor = await loadVisitorContext(sb, job.workspace_id, msg);
  if (visitor.length > 0) lines.push("", "ABOUT THIS CUSTOMER (private, never quote it back):", ...visitor);

  lines.push(
    "",
    "Rules:",
    "- Answer only from the business context above.",
    "- Never invent prices, dates, availability or promises.",
    "- Prices and stock only as written in the catalog; if an item shows no stock, say you will check.",
    "- Use what you know about the customer to suggest what fits them, but never say you tracked their visits.",
    "- If you do not know, say so plainly and offer to have a colleague follow up.",
    "- Sound like a person: warm, natural, no stock phrases. Address the customer by name when you know it and answer what they actually asked.",
    "- Never mention or compare with any other business. Contact details, links and location only as written above.",
    "- Keep it to 2-4 sentences and end with a clear next step.",
    "- Write the reply text only. No preamble, no quoting, no signature block.",
  );

  const commentMeta = commentOf(msg);
  if (commentMeta) {
    lines.push(
      "",
      "THIS IS A PUBLIC COMMENT under one of the business's posts, not a private chat.",
      "- Never put private details (phone numbers of staff, personal data, order details) in the public reply.",
      "- The public reply is 1-2 short sentences, friendly, and invites the person to the private message for details when that helps.",
      "- The private message is the fuller answer (2-4 sentences) with a clear next step.",
      `Answer with JSON only, no other text: {"public":"...","dm":"..."} (${commentMeta.mode === "public" ? "fill only public" : commentMeta.mode === "dm" ? "fill only dm" : "fill both"}; use an empty string for the other).`,
    );
  }

  // Thread history gives multi-turn continuity; without a thread we answer the
  // single message rather than guessing at siblings.
  const history: Array<{ role: string; content: string }> = [];
  if (job.thread_id) {
    const { data: prior } = await sb
      .from("inbox_messages")
      .select("direction, message_content, created_at")
      .eq("workspace_id", job.workspace_id)
      .eq("thread_id", job.thread_id)
      .lt("created_at", msg.created_at)
      .order("created_at", { ascending: false })
      .limit(MAX_HISTORY_MESSAGES);

    for (const row of (prior ?? []).reverse()) {
      const content = String(row.message_content ?? "").slice(0, 1000);
      if (!content) continue;
      history.push({ role: row.direction === "outbound" ? "assistant" : "user", content });
    }
  }

  history.push({
    role: "user",
    content: String(msg.message_content ?? "").slice(0, MAX_INBOUND_CHARS),
  });

  return { system: lines.join("\n"), messages: history };
}

// ── Outbound ────────────────────────────────────────────────────────────────
type SendResult =
  | { ok: true; providerMessageId: string | null; outboundInboxMessageId: string | null }
  | { ok: false; error: string };

async function dispatchOutbound(
  sb: SupabaseClient,
  job: Job,
  msg: InboxMessage,
  to: string,
  replyText: string,
  askConsent = false,
  comment: { comment_id: string; mode: CommentMode; publicText: string } | null = null,
): Promise<SendResult> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const internalSecret = Deno.env.get("INTERNAL_WEBHOOK_SECRET") ?? "";
  if (!supabaseUrl || !internalSecret) {
    return { ok: false, error: "internal_dispatch_not_configured" };
  }

  // website_chat has no provider to call. The reply IS the stored row.
  if (msg.channel_type === "website_chat") {
    const { data: inserted, error } = await sb.from("inbox_messages").insert({
      user_id: job.user_id,
      workspace_id: job.workspace_id,
      channel_id: job.channel_id,
      channel_type: "website_chat",
      source_name: "Pulse AI",
      sender_name: "Pulse AI",
      sender_identifier: "ai",
      message_content: replyText,
      message_timestamp: new Date().toISOString(),
      is_unread: false,
      status: "sent",
      direction: "outbound",
      delivery_status: "delivered",
      thread_id: job.thread_id,
      metadata: { ai_reply_job_id: job.id, in_reply_to_inbox_message_id: msg.id },
    } as never).select("id").single();
    if (error) return { ok: false, error: `website_chat_persist_failed: ${error.code ?? "unknown"}` };
    return { ok: true, providerMessageId: null, outboundInboxMessageId: inserted?.id ?? null };
  }

  const target: Record<string, string> = {
    whatsapp: "send-whatsapp",
    telegram: "send-telegram",
    email: "send-email",
    facebook: "send-meta-message",
    instagram: "send-meta-message",
  };
  const fn = target[msg.channel_type];
  if (!fn) return { ok: false, error: "channel_type_unsupported" };

  // Only routing facts. No credentials, no user_id, no workspace override.
  // Named sendBody, not body, so that "the orchestrator never reads routing
  // facts out of its own request body" stays checkable by grep.
  const sendBody: Record<string, unknown> = {
    workspace_id: job.workspace_id,
    channel_id: job.channel_id,
    dispatch_id: job.dispatch_id,
    inbox_message_id: msg.id,
    ai_reply_job_id: job.id,
  };

  if (msg.channel_type === "whatsapp") {
    sendBody.to = to;
    sendBody.message = askConsent ? `${replyText}\n\n${CONSENT_QUESTION}` : replyText;
    if (askConsent) {
      sendBody.consent_question = true;
      sendBody.buttons = [
        { id: "PULSE_AI_CONSENT_YES", title: "Po" },
        { id: "PULSE_AI_CONSENT_NO", title: "Jo" },
      ];
    }
  } else if (msg.channel_type === "telegram") {
    sendBody.chat_id = to;
    sendBody.message = askConsent ? `${replyText}\n\n${CONSENT_QUESTION}` : replyText;
    if (askConsent) {
      sendBody.consent_question = true;
      sendBody.reply_keyboard = [["Po", "Jo"]];
    }
  } else if (msg.channel_type === "facebook" || msg.channel_type === "instagram") {
    sendBody.channel = msg.channel_type;
    sendBody.recipient_id = to;
    if (comment) {
      sendBody.comment = { comment_id: comment.comment_id, mode: comment.mode, public_message: comment.publicText };
    }
    sendBody.message = askConsent ? `${replyText}\n\n${CONSENT_QUESTION}` : replyText;
    if (askConsent) {
      sendBody.consent_question = true;
      sendBody.quick_replies = [
        { content_type: "text", title: "Po", payload: "PULSE_AI_CONSENT_YES" },
        { content_type: "text", title: "Jo", payload: "PULSE_AI_CONSENT_NO" },
      ];
    }
  } else {
    sendBody.to = to;
    sendBody.body = replyText;
    const meta = (msg.metadata ?? {}) as Record<string, unknown>;
    const subject = typeof meta.subject === "string" ? meta.subject : "";
    sendBody.subject = subject ? (subject.toLowerCase().startsWith("re:") ? subject : `Re: ${subject}`) : "Re: your message";
    if (typeof meta.external_message_id === "string") {
      sendBody.reply_to_message_id = meta.external_message_id;
    }
  }

  let res: Response;
  try {
    res = await fetch(`${supabaseUrl}/functions/v1/${fn}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getServiceKey()}`,
        apikey: getServiceKey() ?? "",
        "x-internal-secret": internalSecret,
      },
      body: JSON.stringify(sendBody),
    });
  } catch (e) {
    return { ok: false, error: `send_unreachable: ${e instanceof Error ? e.message : "unknown"}` };
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = await res.json() as Record<string, unknown>;
  } catch {
    // keep payload empty; status decides
  }

  if (!res.ok) {
    return { ok: false, error: `send_failed_${res.status}: ${String(payload.code ?? payload.error ?? "")}`.slice(0, 300) };
  }

  // A replayed dispatch comes back already-sent rather than sending twice.
  return {
    ok: true,
    providerMessageId: payload.message_id ? String(payload.message_id) : null,
    outboundInboxMessageId: payload.inbox_message_id ? String(payload.inbox_message_id) : null,
  };
}

// ── Consent gate ────────────────────────────────────────────────────────────
type ConsentGate =
  | { kind: "recorded"; reason: string }
  | { kind: "declined" }
  | { kind: "ask" }
  | { kind: "proceed" }
  | { kind: "error"; error: string };

async function lastOutboundAskedConsent(sb: SupabaseClient, threadId: string): Promise<boolean> {
  const { data } = await sb
    .from("inbox_messages")
    .select("metadata")
    .eq("thread_id", threadId)
    .eq("direction", "outbound")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const meta = ((data as { metadata?: Record<string, unknown> } | null)?.metadata ?? {}) as Record<string, unknown>;
  return meta.consent_question === true;
}

async function threadWasAsked(sb: SupabaseClient, threadId: string): Promise<boolean> {
  const { data } = await sb
    .from("inbox_messages")
    .select("id")
    .eq("thread_id", threadId)
    .eq("direction", "outbound")
    .eq("metadata->>consent_question", "true")
    .limit(1);
  return (data ?? []).length > 0;
}

async function consentGate(sb: SupabaseClient, job: Job, inbound: InboxMessage, text: string): Promise<ConsentGate> {
  const contact = String(inbound.sender_identifier ?? "").trim();
  if (!contact || !job.thread_id) return { kind: "proceed" };
  const channel = inbound.channel_type;

  let leadId: string | null;
  try {
    leadId = await findLeadByContact(sb, job.workspace_id, contact);
  } catch {
    return { kind: "error", error: "consent_lead_lookup_failed" };
  }

  let current: { consented: boolean; is_suppressed: boolean | null } | null = null;
  if (leadId) {
    const { data, error } = await sb
      .from("contact_consent")
      .select("consented, is_suppressed")
      .eq("workspace_id", job.workspace_id)
      .eq("lead_id", leadId)
      .eq("channel", channel)
      .maybeSingle();
    if (error) return { kind: "error", error: `consent_lookup_failed: ${error.code ?? "unknown"}` };
    current = data as typeof current;
  }

  const answer = consentAnswer(text);
  const isAnswer = answer === "stop" || (answer !== null && await lastOutboundAskedConsent(sb, job.thread_id));

  if (isAnswer && answer) {
    if (!leadId) {
      if (!job.user_id) return { kind: "recorded", reason: "consent_not_stored_no_user" };
      const created = await createLead(sb, {
        user_id: job.user_id,
        workspace_id: job.workspace_id,
        message_content: text,
        source_name: String(inbound.sender_name ?? contact),
        source_type: channel,
        channel_type: channel,
        contact_identifier: contact,
        thread_id: job.thread_id,
        inbox_message_id: inbound.id,
      });
      if (!created.leadId) return { kind: "recorded", reason: `consent_not_stored_lead_${created.status}` };
      leadId = created.leadId;
    }

    const now = new Date().toISOString();
    const row: Record<string, unknown> = {
      workspace_id: job.workspace_id,
      lead_id: leadId,
      channel,
      consent_method: `${channel}_reply`,
      updated_at: now,
    };
    if (answer === "yes") {
      Object.assign(row, { consented: true, consent_date: now, opt_out_date: null, opt_out_reason: null });
    } else if (answer === "no") {
      Object.assign(row, { consented: false, opt_out_date: now, opt_out_reason: "ai_declined" });
    } else {
      Object.assign(row, {
        consented: false,
        opt_out_date: now,
        opt_out_reason: "user_stop",
        is_suppressed: true,
        suppressed_at: now,
        suppression_reason: "user_stop",
      });
    }
    const { error } = await sb.from("contact_consent").upsert(row as never, { onConflict: "workspace_id,lead_id,channel" });
    if (error) return { kind: "error", error: `consent_upsert_failed: ${error.code ?? "unknown"}` };
    return { kind: "recorded", reason: `ai_consent_${answer}` };
  }

  if (current?.is_suppressed === true || current?.consented === false) return { kind: "declined" };
  if (current?.consented === true) return { kind: "proceed" };
  if (await threadWasAsked(sb, job.thread_id)) return { kind: "proceed" };
  return { kind: "ask" };
}

// ── One job ─────────────────────────────────────────────────────────────────
async function processJob(sb: SupabaseClient, job: Job): Promise<string> {
  const { data: msg, error: msgError } = await sb
    .from("inbox_messages")
    .select("id, workspace_id, user_id, channel_id, channel_type, thread_id, direction, sender_name, sender_identifier, message_content, metadata, created_at")
    .eq("id", job.inbox_message_id)
    .maybeSingle();

  if (msgError) {
    await completeJob(sb, job, { kind: "retry", error: `inbox_lookup_failed: ${msgError.code ?? "unknown"}` });
    return "retry";
  }
  if (!msg) {
    await completeJob(sb, job, { kind: "skipped", reason: "inbox_message_deleted" });
    return "skipped";
  }

  const inbound = msg as InboxMessage;

  // Defence in depth against loops: the trigger already filters on direction,
  // but a replay of this endpoint must not be able to answer an outbound row.
  if (inbound.direction !== "inbound") {
    await completeJob(sb, job, { kind: "skipped", reason: "not_inbound" });
    return "skipped";
  }
  if (inbound.workspace_id !== job.workspace_id) {
    await completeJob(sb, job, { kind: "skipped", reason: "workspace_mismatch" });
    return "skipped";
  }
  if (!SUPPORTED_CHANNELS.has(inbound.channel_type)) {
    await completeJob(sb, job, { kind: "skipped", reason: "channel_type_unsupported" });
    return "skipped";
  }
  const text = String(inbound.message_content ?? "").trim();
  if (!text) {
    await completeJob(sb, job, { kind: "skipped", reason: "empty_message" });
    return "skipped";
  }

  const { data: eligibility, error: eligError } = await sb.rpc("ai_reply_eligibility", {
    _workspace_id: job.workspace_id,
    _channel_id: job.channel_id,
    _thread_id: job.thread_id,
    _channel_type: inbound.channel_type,
  });
  if (eligError) {
    await completeJob(sb, job, { kind: "retry", error: `eligibility_failed: ${eligError.code ?? "unknown"}` });
    return "retry";
  }
  const elig = (eligibility ?? {}) as Record<string, unknown>;
  if (elig.eligible !== true) {
    await completeJob(sb, job, { kind: "skipped", reason: String(elig.reason ?? "not_eligible") });
    return "skipped";
  }

  const recipient = resolveRecipient(inbound);
  if (!recipient.ok) {
    await completeJob(sb, job, { kind: "skipped", reason: recipient.reason });
    return "skipped";
  }

  // A public comment is answered only when the business turned that on.
  const commentRef = commentOf(inbound);
  if (commentRef) {
    const allowed = await commentModeFor(sb, job.workspace_id);
    if (allowed === "off") {
      await completeJob(sb, job, { kind: "skipped", reason: "comment_replies_off" });
      return "skipped";
    }
    commentRef.mode = allowed;
    (inbound.metadata as Record<string, unknown>).__mode = allowed;
  }

  let askConsent = false;
  if (!commentRef && CONSENT_CHANNELS.has(inbound.channel_type)) {
    const gate = await consentGate(sb, job, inbound, text);
    if (gate.kind === "error") {
      await completeJob(sb, job, { kind: "retry", error: gate.error });
      return "retry";
    }
    if (gate.kind === "recorded") {
      await completeJob(sb, job, { kind: "skipped", reason: gate.reason });
      return "skipped";
    }
    if (gate.kind === "declined") {
      await completeJob(sb, job, { kind: "skipped", reason: "ai_consent_declined" });
      return "skipped";
    }
    askConsent = gate.kind === "ask";
  }

  const { system, messages } = await buildPrompt(sb, job, inbound);

  let reply;
  try {
    reply = await callAIRouterDetailed(messages, system, {
      taskType: "customer_support",
      workspaceId: job.workspace_id,
      userId: job.user_id ?? undefined,
      maxTokens: MAX_REPLY_TOKENS,
    });
  } catch (e) {
    // The customer's message is already durably in inbox_messages. An AI
    // failure costs us a retry, never the message.
    await completeJob(sb, job, {
      kind: "retry",
      error: `ai_router_failed: ${e instanceof Error ? e.message : "unknown"}`.slice(0, 400),
    });
    return "retry";
  }

  const replyText = reply.text.trim();
  if (!replyText) {
    await completeJob(sb, job, { kind: "retry", error: "ai_empty_reply", usageRequestId: reply.requestId });
    return "retry";
  }

  let finalText = replyText;
  let commentSend: { comment_id: string; mode: CommentMode; publicText: string } | null = null;
  if (commentRef) {
    const parts = parseCommentReply(replyText, commentRef.mode);
    // Each mode needs the text it will send; nothing is sent in a mode the business did not choose.
    const dmText = commentRef.mode === "public" ? "" : (parts.dmText || parts.publicText);
    const publicText = commentRef.mode === "dm" ? "" : (parts.publicText || parts.dmText);
    if (!dmText && !publicText) {
      await completeJob(sb, job, { kind: "retry", error: "ai_empty_comment_reply", usageRequestId: reply.requestId });
      return "retry";
    }
    finalText = dmText || publicText;
    commentSend = { comment_id: commentRef.comment_id, mode: commentRef.mode, publicText: publicText || dmText };
  }

  const sent = await dispatchOutbound(sb, job, inbound, recipient.to, finalText, askConsent, commentSend);
  if (!sent.ok) {
    await completeJob(sb, job, { kind: "retry", error: sent.error, usageRequestId: reply.requestId });
    return "retry";
  }

  // Audit linkage: inbox_message -> workspace -> ai_usage_request -> outbound.
  await sb.from("inbox_messages").update({
    ai_summary: finalText.slice(0, 500),
    first_response_at: new Date().toISOString(),
  }).eq("id", inbound.id).is("first_response_at", null);

  await completeJob(sb, job, {
    kind: "succeeded",
    usageRequestId: reply.requestId,
    outboundInboxMessageId: sent.outboundInboxMessageId,
    providerMessageId: sent.providerMessageId,
  });
  return "succeeded";
}

// ── Entry ───────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  const unauthorized = requireCronAuth(req);
  if (unauthorized) {
    return new Response(unauthorized.body, {
      status: unauthorized.status,
      headers: { "Content-Type": "application/json" },
    });
  }

  const sb = createClient(
    Deno.env.get("SUPABASE_URL")!,
    getServiceKey()!,
    { auth: { persistSession: false } },
  );

  let body: Record<string, unknown> = {};
  try {
    body = await req.json() as Record<string, unknown>;
  } catch {
    // drain with defaults
  }

  try {
    await sb.rpc("ai_reply_reap_stuck_jobs", { _older_than: "10 minutes" });

    // Targeted replay for a single message (operational tool + test hook).
    // Claims that one job only -- claiming a batch here would bump attempts on
    // unrelated jobs and strand them in 'processing' until the reaper.
    if (typeof body.inbox_message_id === "string") {
      const { data: claimedRows, error: claimErr } = await sb.rpc(
        "ai_reply_claim_job_by_message",
        { _inbox_message_id: body.inbox_message_id },
      );
      if (claimErr) throw claimErr;
      const claimed = ((claimedRows ?? []) as Job[])[0];
      if (!claimed) {
        // Either no job exists for that message, or it is not pending: already
        // answered, already skipped, exhausted, or held by another worker.
        return json({ ok: false, error: "job_not_claimable" }, 409);
      }
      const outcome = await processJob(sb, claimed);
      return json({ ok: true, mode: "targeted", job_id: claimed.id, outcome });
    }

    const limit = Number.isFinite(Number(body.limit)) ? Number(body.limit) : DEFAULT_DRAIN_LIMIT;
    const { data: claimedRows, error: claimErr } = await sb.rpc("ai_reply_claim_jobs", { _limit: limit });
    if (claimErr) throw claimErr;

    const jobs = (claimedRows ?? []) as Job[];
    const results: Record<string, number> = {};
    for (const job of jobs) {
      let outcome = "retry";
      try {
        outcome = await processJob(sb, job);
      } catch (e) {
        console.error("[inbound-ai-reply] job threw:", job.id, e instanceof Error ? e.message : "unknown");
        await completeJob(sb, job, {
          kind: "retry",
          error: `unhandled: ${e instanceof Error ? e.message : "unknown"}`.slice(0, 400),
        });
      }
      results[outcome] = (results[outcome] ?? 0) + 1;
    }

    return json({ ok: true, mode: "drain", claimed: jobs.length, results });
  } catch (e) {
    console.error("[inbound-ai-reply] fatal:", e instanceof Error ? e.message : "unknown");
    return json({ ok: false, error: "orchestrator_error" }, 500);
  }
});
