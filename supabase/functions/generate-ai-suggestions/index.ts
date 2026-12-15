import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { roleCharter } from "../_shared/ai-roles.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { getServiceKey } from "../_shared/admin-client.ts";
import { routerChatCompletion } from "../_shared/router-chat-compat.ts";
import { hasCronSecretHeader } from "../_shared/cron-auth.ts";
import { runScannerTick } from "./scanner.ts";
import {
  busiestPlatform,
  connectedPostablePlatforms,
  loadAudienceMessages,
  loadScheduleSlots,
  recommendSlot,
  redactPersonalData,
} from "../_shared/ai-scanner.ts";

const ALLOW_ANY_ORIGIN = false;
const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: ALLOW_ANY_ORIGIN });

// Each focus category maps to ONE canonical action_type written to
// ai_suggested_actions. The frontend (/ai-decisions?focus=...) filters by
// exact match on this value, so suggestions never leak across tabs.
type Focus = "posts" | "offers" | "replies" | "campaigns" | "seo" | "competitors";

const ACTION_TYPE: Record<Focus, string> = {
  posts: "suggest_post",
  offers: "suggest_offer",
  replies: "suggest_reply",
  campaigns: "suggest_campaign",
  seo: "seo_opportunity",
  competitors: "competitor_insight",
};

const PROMPT_BY_FOCUS: Record<Focus, (ctx: Record<string, unknown>) => string> = {
  posts: (ctx) => `You are a social media strategist for a real business.
Business context: ${JSON.stringify(ctx.business ?? {})}
Scanned material (the ONLY facts you may use; each line has an id in brackets):
${ctx.material_text}
Allowed platforms (connected channels): ${JSON.stringify(ctx.platforms ?? [])}
Suggest up to 3 posts that answer a real customer request or promote a real offer from the material.
Never invent products, prices or customer requests. If the material supports nothing, return [].
For each, return:
- title: short post headline (max 8 words)
- description: the post copy (2-4 sentences, no phone numbers, emails or customer names)
- platform: one of the allowed platforms
- evidence: array of the bracket ids it is based on
- impact_estimate: one of "Low", "Medium", "High"
- confidence: integer 0-100
Return ONLY a JSON array of objects with keys: title, description, platform, evidence, impact_estimate, confidence.`,

  offers: (ctx) => `You are a pricing/promotions strategist for a SaaS business.
Business context: ${JSON.stringify(ctx)}
Suggest 3 specific pricing, bundle, or promotional offers worth running. For each, return:
- title: short offer name
- description: 1-2 sentences explaining the offer and why it fits the signals
- impact_estimate: one of "Low", "Medium", "High"
- confidence: integer 0-100
Return ONLY a JSON array of objects with keys: title, description, impact_estimate, confidence.`,

  replies: (ctx) => `You are a customer support/sales assistant for a SaaS business.
Recent unanswered or stale conversations: ${JSON.stringify(ctx)}
Draft 3 specific reply suggestions for the conversations that need a response. For each, return:
- title: short label naming who/what the reply addresses
- description: the actual drafted reply text (2-4 sentences)
- impact_estimate: one of "Low", "Medium", "High"
- confidence: integer 0-100
Return ONLY a JSON array of objects with keys: title, description, impact_estimate, confidence.`,

  campaigns: (ctx) => `You are a campaign strategist for a SaaS business communication platform.
Business context: ${JSON.stringify(ctx)}
Suggest 3 specific broadcast/outreach campaigns worth running next. For each, return:
- title: short campaign name
- description: 1-2 sentences on the campaign's goal, audience, and channel
- impact_estimate: one of "Low", "Medium", "High"
- confidence: integer 0-100
Return ONLY a JSON array of objects with keys: title, description, impact_estimate, confidence.`,

  seo: (ctx) => `You are an SEO strategist analyzing a business website.
Business context: ${JSON.stringify(ctx)}
Suggest 3 specific SEO opportunities (keyword gaps, ranking issues, content gaps). For each, return:
- title: short opportunity name
- description: 1-2 sentences explaining the gap and the recommended fix
- impact_estimate: one of "Low", "Medium", "High"
- confidence: integer 0-100
Return ONLY a JSON array of objects with keys: title, description, impact_estimate, confidence.`,

  competitors: (ctx) => `You are a competitive intelligence analyst.
Business context and known competitor signals: ${JSON.stringify(ctx)}
Suggest 3 specific competitive plays the business should consider, inspired by what competitors are doing. For each, return:
- title: short play name
- description: 1-2 sentences explaining the play and the competitor signal behind it
- impact_estimate: one of "Low", "Medium", "High"
- confidence: integer 0-100
Return ONLY a JSON array of objects with keys: title, description, impact_estimate, confidence.`,
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });

  try {
    const body = await req.json().catch(() => ({}));

    // AI Scanner periodik (pg_cron, X-Cron-Secret). Jeton këtu sepse projekti
    // ka arritur kufirin e numrit të edge functions.
    if (body?.action === "scanner_tick") return await runScannerTick(req, body);

    const { focus } = body;
    if (!focus || !(focus in ACTION_TYPE)) {
      throw new Error(`focus must be one of: ${Object.keys(ACTION_TYPE).join(", ")}`);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = getServiceKey()!;
    const sb = createClient(supabaseUrl, serviceKey);

    // Auth: an internal worker (X-Cron-Secret) may act for body.user_id; a browser
    // caller always acts as itself — body.user_id is ignored for them.
    let user_id: string;
    let workspace_id: string | null = body.workspace_id ?? null;
    if (hasCronSecretHeader(req)) {
      if (!body.user_id) throw new Error("user_id required");
      user_id = String(body.user_id);
    } else {
      const authHeader = req.headers.get("Authorization") ?? "";
      const token = authHeader.replace(/^Bearer\s+/i, "");
      const userData = token ? (await sb.auth.getUser(token)).data : null;
      if (!userData?.user) {
        return new Response(JSON.stringify({ error: "Not authenticated" }), {
          status: 401,
          headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
      user_id = userData.user.id;
    }
    if (workspace_id) {
      const { data: allowed } = await sb.rpc("has_workspace_role_for_user", {
        _user_id: user_id,
        _workspace_id: workspace_id,
        _roles: ["owner", "admin", "member"],
      });
      if (!allowed) {
        return new Response(JSON.stringify({ error: "Forbidden" }), {
          status: 403,
          headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
    }

    // Light context pull — kept intentionally small per-focus so each
    // category gets relevant signals without an expensive full scan.
    const ctx: Record<string, unknown> = {};

    const { data: bizProfile } = await sb
      .from("business_profiles")
      .select("business_name, industry, short_description, target_audience, main_services, workspace_id")
      .eq("user_id", user_id)
      .maybeSingle();
    if (bizProfile) ctx.business = bizProfile;
    if (!workspace_id && bizProfile?.workspace_id) workspace_id = bizProfile.workspace_id;

    // Posts are grounded in real scanned material and carry "where and when".
    const evidenceIds = new Map<string, { kind: string; id: string }>();
    let postPlatforms: string[] = [];
    let audience: Awaited<ReturnType<typeof loadAudienceMessages>> = [];
    if (focus === "posts") {
      if (!workspace_id) throw new Error("workspace_id required for posts");
      const lines: string[] = [];
      const { data: insights } = await sb
        .from("scan_insights")
        .select("id, insight_type, title, description")
        .eq("workspace_id", workspace_id)
        .in("insight_type", ["product", "service", "offer", "pricing", "business_info", "social_post"])
        .order("created_at", { ascending: false })
        .limit(25);
      (insights ?? []).forEach((row: Record<string, string>, i: number) => {
        evidenceIds.set(`I${i + 1}`, { kind: "insight", id: row.id });
        lines.push(`[I${i + 1}] (${row.insight_type}) ${row.title}: ${String(row.description ?? "").slice(0, 250)}`);
      });
      audience = await loadAudienceMessages(sb, workspace_id, new Date(Date.now() - 30 * 86400_000).toISOString());
      audience.slice(0, 40).forEach((m, i) => {
        evidenceIds.set(`M${i + 1}`, { kind: "message", id: m.id });
        lines.push(`[M${i + 1}] (${m.channel_type}) ${redactPersonalData(m.text).slice(0, 250)}`);
      });
      if (!lines.length) {
        return new Response(JSON.stringify({ inserted: 0, focus, reason: "no_scanned_material" }), {
          headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
      postPlatforms = await connectedPostablePlatforms(sb, workspace_id);
      ctx.material_text = lines.join("\n");
      ctx.platforms = postPlatforms;
    }

    if (focus === "replies") {
      const { data: staleThreads } = await sb
        .from("inbox_messages")
        .select("id, sender_name, message_preview, created_at")
        .eq("user_id", user_id)
        .is("first_response_at", null)
        .order("created_at", { ascending: false })
        .limit(5);
      ctx.stale_conversations = staleThreads || [];
    }

    if (focus === "competitors") {
      const { data: alerts } = await sb
        .from("competitor_alerts")
        .select("competitor_name, alert_type, details, created_at")
        .eq("user_id", user_id)
        .order("created_at", { ascending: false })
        .limit(5);
      ctx.competitor_alerts = alerts || [];
    }

    if (focus === "seo") {
      const { data: scanRows } = await sb
        .from("business_scans")
        .select("scan_type, findings, created_at")
        .eq("user_id", user_id)
        .eq("scan_type", "seo")
        .order("created_at", { ascending: false })
        .limit(3);
      ctx.seo_scans = scanRows || [];
    }

    const prompt = `${roleCharter("scanner_ai")}\n\n${PROMPT_BY_FOCUS[focus as Focus](ctx)}`;

    const aiResp = await routerChatCompletion({
        model: "google/gemini-2.5-flash-lite",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.4,
      }, { workspaceId: workspace_id || bizProfile?.workspace_id || undefined, userId: user_id, authHeader: hasCronSecretHeader(req) ? null : req.headers.get("Authorization"), taskType: focus === "replies" ? "sales_reply" : focus === "seo" ? "web_research" : "marketing_copy" });

    if (!aiResp.ok) {
      const errText = await aiResp.text();
      throw new Error(`AI gateway error: ${aiResp.status} ${errText}`);
    }

    const aiData = await aiResp.json();
    const content = aiData.choices?.[0]?.message?.content || "[]";

    let suggestions: Array<{ title: string; description: string; impact_estimate: string; confidence: number; platform?: string; evidence?: string[] }> = [];
    try {
      const cleaned = content.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
      suggestions = JSON.parse(cleaned);
    } catch {
      throw new Error("Could not parse AI response as JSON");
    }

    const actionType = ACTION_TYPE[focus as Focus];
    if (!Array.isArray(suggestions)) suggestions = [];

    // Posts: keep only suggestions that cite real material, then attach platform + time.
    const postExtras = new Map<number, Record<string, unknown>>();
    if (focus === "posts") {
      const schedules = await loadScheduleSlots(sb, workspace_id!);
      const taken = new Set<string>();
      const now = new Date();
      suggestions = suggestions.filter((s) => Array.isArray(s.evidence) && s.evidence.some((k) => evidenceIds.has(String(k))));
      suggestions.forEach((s, i) => {
        const requested = String(s.platform ?? "").toLowerCase().replace(/^x$/, "twitter");
        const platform = postPlatforms.includes(requested) ? requested : busiestPlatform(postPlatforms, audience);
        const slot = platform
          ? recommendSlot({ platform, schedules, messages: audience, now, taken })
          : { recommended_at: null, basis: "no_data", sample_size: 0 };
        postExtras.set(i, {
          platform,
          recommended_at: slot.recommended_at,
          time_basis: slot.basis,
          time_sample_size: slot.sample_size,
          caption: s.description || "",
          evidence: (s.evidence ?? []).map((k) => evidenceIds.get(String(k))).filter(Boolean),
        });
      });
    }

    const rows = suggestions.slice(0, 5).map((s, i) => ({
      workspace_id: workspace_id || null,
      user_id,
      action_type: actionType,
      title: s.title?.slice(0, 200) || "Untitled suggestion",
      description: s.description || "",
      confidence: Number.isFinite(s.confidence) ? Math.max(0, Math.min(100, s.confidence)) : 60,
      impact_estimate: s.impact_estimate || "Medium",
      status: "pending",
      source_signal: `generate-ai-suggestions:${focus}`,
      action_payload: { focus, ...(postExtras.get(i) ?? {}) },
    }));

    if (rows.length > 0) {
      const { error: insertError } = await sb.from("ai_suggested_actions").insert(rows);
      if (insertError) throw insertError;
    }

    return new Response(JSON.stringify({ inserted: rows.length, focus, action_type: actionType }), {
      headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("generate-ai-suggestions error:", e);
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 400,
      headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  }
});
