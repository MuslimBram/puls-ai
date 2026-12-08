import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { requireInternalSecret } from "../_shared/cron-auth.ts";
import { getServiceKey } from "../_shared/admin-client.ts";
import {
  blocksNormalIngress,
  extractSecurityUrls,
  scanInboundContent,
} from "../_shared/content-security-client.ts";

const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: true });

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 60;
const RATE_WINDOW = 60_000;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW });
    return true;
  }
  if (entry.count >= RATE_LIMIT) return false;
  entry.count++;
  return true;
}

type Sb = ReturnType<typeof createClient>;
const VISITOR_KEY_PATTERN = /^v:[A-Za-z0-9-]{8,64}$/;
const NEW_VISIT_GAP_MS = 30 * 60_000;

/**
 * One profile per (workspace, visitor key). The key exists only for visitors
 * who accepted the widget banner, so nothing here runs without that consent.
 */
async function upsertVisitor(
  supabase: Sb,
  args: {
    userId: string;
    workspaceId: string;
    visitorKey: string;
    kind: "page_view" | "message";
    name?: string | null;
    email?: string | null;
    contactConsent?: { page_url?: string | null } | null;
  },
): Promise<string | null> {
  const now = new Date();
  const { data: existing, error } = await supabase
    .from("visitor_profiles")
    .select("id, total_visits, total_pages_viewed, total_conversations, last_visit_at, metadata, visitor_name, visitor_email")
    .eq("workspace_id", args.workspaceId)
    .eq("visitor_identifier", args.visitorKey)
    .limit(1)
    .maybeSingle();
  if (error) throw error;

  const metadata = { ...((existing?.metadata as Record<string, unknown> | null) ?? {}) };
  if (args.contactConsent) {
    metadata.contact_consent = {
      email: true,
      method: "webchat_checkbox",
      at: now.toISOString(),
      page_url: args.contactConsent.page_url ?? null,
    };
  }

  if (existing) {
    const last = existing.last_visit_at ? new Date(existing.last_visit_at).getTime() : 0;
    const newVisit = now.getTime() - last > NEW_VISIT_GAP_MS;
    const { error: upErr } = await supabase.from("visitor_profiles").update({
      total_visits: (existing.total_visits ?? 0) + (newVisit ? 1 : 0),
      total_pages_viewed: (existing.total_pages_viewed ?? 0) + (args.kind === "page_view" ? 1 : 0),
      total_conversations: (existing.total_conversations ?? 0) + (args.kind === "message" ? 1 : 0),
      last_visit_at: now.toISOString(),
      visitor_name: existing.visitor_name || args.name || null,
      visitor_email: args.email || existing.visitor_email || null,
      metadata,
      updated_at: now.toISOString(),
    } as never).eq("id", existing.id);
    if (upErr) throw upErr;
    return existing.id as string;
  }

  const { data: inserted, error: insErr } = await supabase.from("visitor_profiles").insert({
    user_id: args.userId,
    workspace_id: args.workspaceId,
    visitor_identifier: args.visitorKey,
    visitor_name: args.name || null,
    visitor_email: args.email || null,
    classification: "curious_visitor",
    intent_score: 0,
    total_visits: 1,
    total_pages_viewed: args.kind === "page_view" ? 1 : 0,
    total_conversations: args.kind === "message" ? 1 : 0,
    first_seen_at: now.toISOString(),
    last_visit_at: now.toISOString(),
    metadata,
  } as never).select("id").single();
  if (insErr) throw insErr;
  return (inserted?.id as string) ?? null;
}

async function recordVisitorEvent(
  supabase: Sb,
  args: {
    userId: string;
    workspaceId: string;
    visitorId: string;
    eventType: string;
    title?: string | null;
    metadata: Record<string, unknown>;
  },
) {
  const { error } = await supabase.from("visitor_events").insert({
    user_id: args.userId,
    workspace_id: args.workspaceId,
    visitor_id: args.visitorId,
    event_type: args.eventType,
    event_title: args.title ?? null,
    metadata: args.metadata,
  } as never);
  if (error) throw error;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "POST required" }), {
      status: 405,
      headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  }

  const unauth = requireInternalSecret(req);
  if (unauth) {
    return new Response(unauth.body, {
      status: unauth.status,
      headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  }

  const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(clientIp)) {
    return new Response(JSON.stringify({ error: "Too many requests" }), {
      status: 429,
      headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, getServiceKey()!);

  try {
    const body = await req.json();
    const { visitor_name, visitor_email, message, page_url, channel_id } = body;
    const eventId = typeof body.event_id === "string" ? body.event_id.trim() : "";
    const visitorKey = typeof body.visitor_key === "string" && VISITOR_KEY_PATTERN.test(body.visitor_key)
      ? body.visitor_key
      : null;

    if (body.kind === "page_view") {
      if (!channel_id || !visitorKey || eventId.length < 8 || eventId.length > 200 || !/^[A-Za-z0-9:_-]+$/.test(eventId)) {
        return new Response(JSON.stringify({ error: "invalid page_view" }), {
          status: 400,
          headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
      const { data: pvChannels, error: pvErr } = await supabase
        .from("channels")
        .select("id, user_id, workspace_id")
        .eq("id", channel_id)
        .eq("channel_type", "website_chat")
        .eq("is_enabled", true);
      if (pvErr) throw pvErr;
      const ch = pvChannels?.length === 1 ? pvChannels[0] : null;
      if (!ch?.workspace_id || !ch.user_id) {
        return new Response(JSON.stringify({ error: "Invalid channel mapping" }), {
          status: 403,
          headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
      // Replays of the same page view are dropped.
      const { data: seen } = await supabase
        .from("visitor_events")
        .select("id")
        .eq("workspace_id", ch.workspace_id)
        .contains("metadata", { event_id: eventId })
        .limit(1);
      if ((seen ?? []).length > 0) {
        return new Response(JSON.stringify({ ok: true, duplicate: true }), {
          headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
      const visitorId = await upsertVisitor(supabase, {
        userId: ch.user_id, workspaceId: ch.workspace_id, visitorKey, kind: "page_view",
      });
      if (visitorId) {
        const pageTitle = typeof body.page_title === "string" ? body.page_title.slice(0, 300) : null;
        const pageUrl = typeof page_url === "string" ? page_url.slice(0, 2048) : null;
        await recordVisitorEvent(supabase, {
          userId: ch.user_id, workspaceId: ch.workspace_id, visitorId,
          eventType: "page_view", title: pageTitle,
          metadata: { event_id: eventId, page_url: pageUrl },
        });
      }
      return new Response(JSON.stringify({ ok: true, duplicate: false }), {
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    if (!channel_id || !message || !eventId) {
      return new Response(JSON.stringify({ error: "channel_id and message are required" }), {
        status: 400,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    if (eventId.length < 8 || eventId.length > 200 || !/^[A-Za-z0-9:_-]+$/.test(eventId)) {
      return new Response(JSON.stringify({ error: "invalid event_id" }), {
        status: 400,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    if (typeof message !== "string" || message.length > 5000) {
      return new Response(JSON.stringify({ error: "Invalid message" }), {
        status: 400,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    const { data: channels, error: channelErr } = await supabase
      .from("channels")
      .select("id, user_id, workspace_id, channel_type, is_enabled")
      .eq("id", channel_id)
      .eq("channel_type", "website_chat")
      .eq("is_enabled", true);

    if (channelErr) throw channelErr;
    if (!channels || channels.length !== 1) {
      return new Response(JSON.stringify({ error: "Invalid channel mapping" }), {
        status: 403,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    const channel = channels[0];
    if (!channel.workspace_id || !channel.user_id) {
      return new Response(JSON.stringify({ error: "Channel configuration error" }), {
        status: 403,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    const userId = channel.user_id;
    const workspaceId = channel.workspace_id;

    // Universal Content Security boundary: internal proxy authentication and
    // canonical channel/tenant resolution happen first. Security then owns the
    // event-id + payload replay boundary before any Inbox/keyword/lead effects.
    const security = await scanInboundContent({
      workspace_id: workspaceId,
      source: "webchat",
      event_id: eventId,
      content: message,
      urls: extractSecurityUrls(message),
      attachment: null,
    });

    if (!security.ok) {
      return new Response(JSON.stringify({
        error: "Content security unavailable",
        code: security.code,
      }), {
        status: security.status >= 500 ? 503 : security.status,
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    if (blocksNormalIngress(security.decision)) {
      // Do not reveal the security category to an untrusted public caller.
      return new Response(JSON.stringify({ ok: true, accepted: true, duplicate: security.reused }), {
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    const { data: existing, error: existingError } = await supabase
      .from("inbox_messages")
      .select("id")
      .eq("workspace_id", workspaceId)
      .eq("channel_id", channel_id)
      .eq("provider_message_id", eventId)
      .limit(1)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existing) {
      return new Response(JSON.stringify({ ok: true, duplicate: true, event_id: eventId, matched: 0, lead_id: null }), {
        headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    const { data: keywords, error: keywordsError } = await supabase
      .from("keywords")
      .select("keyword")
      .eq("workspace_id", workspaceId)
      .eq("is_active", true);
    if (keywordsError) throw keywordsError;

    const textLower = message.toLowerCase();
    const matched = (keywords || [])
      .filter((k: { keyword: string }) => textLower.includes(k.keyword.toLowerCase()))
      .map((k: { keyword: string }) => k.keyword);

    const intentScore = matched.length > 0 ? 0.6 : 0.2;
    const priority = matched.length > 0 ? "medium" : "normal";
    let sourceName = "Website Chat";
    if (page_url) {
      try {
        sourceName = `Website (${new URL(page_url).pathname})`;
      } catch {
        sourceName = "Website Chat";
      }
    }

    const { data: inboxMessage, error: inboxErr } = await supabase
      .from("inbox_messages")
      .insert({
        user_id: userId,
        workspace_id: workspaceId,
        channel_id,
        channel_type: "website_chat",
        provider_message_id: eventId,
        source_name: sourceName,
        sender_name: visitor_name || "Website Visitor",
        sender_identifier: visitor_email || "",
        message_content: message,
        message_timestamp: new Date().toISOString(),
        intent_score: intentScore,
        matched_keywords: matched,
        is_unread: true,
        priority,
        status: "new",
        metadata: {
          page_url,
          visitor_email,
          visitor_key: visitorKey,
          contact_consent: body.contact_consent === true && !!visitor_email,
          external_event_id: eventId,
          content_security: {
            event_id: eventId,
            category: security.decision.category,
            risk_score: security.decision.risk_score,
            action: security.decision.action,
          },
        },
      })
      .select("id")
      .single();

    if (inboxErr) {
      if (inboxErr.code === "23505") {
        return new Response(JSON.stringify({ ok: true, duplicate: true, event_id: eventId, matched: 0, lead_id: null }), {
          headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
      throw inboxErr;
    }

    let leadId: string | null = null;
    if (matched.length > 0) {
      const { data: lead, error: leadErr } = await supabase
        .from("leads")
        .insert({
          user_id: userId,
          workspace_id: workspaceId,
          inbox_message_id: inboxMessage.id,
          message_content: message,
          source_name: sourceName,
          source_type: "website_chat",
          message_date: new Date().toISOString(),
          detected_keyword: matched[0],
          intent_score: intentScore,
          status: "new",
        })
        .select("id")
        .single();

      if (leadErr) {
        console.error("webchat-ingest lead creation failed", {
          inbox_message_id: inboxMessage.id,
          workspace_id: workspaceId,
          code: leadErr.code,
        });
      } else {
        leadId = lead?.id ?? null;
      }
    }

    // Visitor memory and consent. Failures here must not lose the message,
    // which is already stored, so they are logged and skipped.
    const consentGiven = body.contact_consent === true && typeof visitor_email === "string" && visitor_email.includes("@");
    try {
      if (visitorKey) {
        const visitorId = await upsertVisitor(supabase, {
          userId, workspaceId, visitorKey, kind: "message",
          name: visitor_name || null,
          email: visitor_email || null,
          contactConsent: consentGiven ? { page_url: page_url ?? null } : null,
        });
        if (visitorId) {
          await recordVisitorEvent(supabase, {
            userId, workspaceId, visitorId,
            eventType: "message",
            title: String(message).slice(0, 120),
            metadata: { event_id: eventId, inbox_message_id: inboxMessage.id, page_url: page_url ?? null },
          });
          if (leadId) {
            await supabase.from("visitor_profiles").update({ lead_id: leadId } as never).eq("id", visitorId);
          }
        }
      }
      if (consentGiven && leadId) {
        await supabase.from("contact_consent").upsert({
          workspace_id: workspaceId,
          lead_id: leadId,
          channel: "email",
          consented: true,
          consent_method: "webchat_checkbox",
          consent_date: new Date().toISOString(),
        } as never, { onConflict: "workspace_id,lead_id,channel" });
      }
    } catch (visitorErr) {
      console.error("webchat-ingest visitor memory failed", {
        inbox_message_id: inboxMessage.id,
        code: (visitorErr as { code?: string })?.code ?? "unknown",
      });
    }

    return new Response(JSON.stringify({
      ok: true,
      duplicate: false,
      event_id: eventId,
      matched: matched.length,
      lead_id: leadId,
    }), {
      headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("webchat-ingest error:", error instanceof Error ? error.message : "Unknown error");
    return new Response(JSON.stringify({ error: "Webchat processing failed" }), {
      status: 500,
      headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  }
});
