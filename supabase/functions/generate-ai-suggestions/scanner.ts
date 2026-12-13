/**
 * scanner.ts — AI Scanner periodik i Pulse AI (brenda generate-ai-suggestions).
 *
 * Thirret nga pg_cron ('ai-scanner-hourly', çdo orë) me X-Cron-Secret dhe
 * body {"action":"scanner_tick"}. Projekti ka arritur kufirin e numrit të
 * edge functions, ndaj skaneri jeton këtu dhe jo në një funksion më vete.
 * Për çdo workspace që e ka radhën (paketë e vlefshme + kadenca e planit ka kaluar,
 * shih public.ai_scanner_due_workspaces):
 *
 *   1. Riskanon burimet e faqeve (scan_sources) → scan-source-extract.
 *   2. Riskanon konkurrentët aktivë → analyze-competitor (scan_competitor_internal).
 *   3. Lexon mesazhet hyrëse reale nga Telegram, WhatsApp dhe kanalet e lidhura
 *      (grupe, kanale, komente, DM) për të parë çfarë kërkon audienca.
 *   4. Një thirrje AI mbi KËTË material: çfarë ofron biznesi, çfarë kërkon audienca,
 *      çfarë postojnë konkurrentët, dhe postime të sugjeruara.
 *   5. Çdo element duhet të citojë prova nga materiali; elementet pa prova hidhen.
 *   6. Postimet marrin platformë (vetëm nga kanalet e lidhura) dhe orë (nga
 *      engagement-i i matur ose orët kur audienca është aktive) — shih _shared/ai-scanner.ts.
 *   7. Rezultati ruhet në ai_scanner_runs; postimet në ai_suggested_actions (suggest_post).
 *
 * Asgjë nuk shpiket: pa material → kalimi shënohet 'skipped' dhe nuk thirret AI.
 */
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

import { getServiceKey } from "../_shared/admin-client.ts";
import { requireCronAuth, internalCronHeaders } from "../_shared/cron-auth.ts";
import { routerChatCompletion } from "../_shared/router-chat-compat.ts";
import {
  busiestPlatform,
  connectedPostablePlatforms,
  loadAudienceMessages,
  loadScheduleSlots,
  recommendSlot,
  isNearDuplicateTitle,
  redactPersonalData,
  activitySlots,
  type AudienceMessage,
} from "../_shared/ai-scanner.ts";

// deno-lint-ignore no-explicit-any
type Sb = any;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const INVOCATION_BUDGET_MS = 125_000; // nën kufirin e edge function
const CALL_TIMEOUT_MS = 70_000;
const AUDIENCE_WINDOW_DAYS = 30;
/** Sa sugjerime postimesh mund të presin vendim njëkohësisht për një workspace. */
const MAX_PENDING_SCANNER_POSTS = 12;
const MAX_MESSAGES_TO_MODEL = 80;

interface DueWorkspace {
  workspace_id: string;
  owner_id: string;
  plan_key: string;
  cadence_hours: number;
  max_sources_per_run: number;
  max_competitors_per_run: number;
  post_suggestions_per_run: number;
  last_run_at: string | null;
}

interface Evidence {
  kind: "insight" | "message" | "competitor_scan" | "competitor_alert";
  id: string;
  label: string;
  channel?: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function callFunction(name: string, body: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: "POST",
      headers: internalCronHeaders(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && !data?.error, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: { error: e instanceof Error ? e.message : String(e) } };
  }
}

// ── 1. Faqet ──────────────────────────────────────────────────────────────────
async function rescanWebsiteSources(sb: Sb, ws: DueWorkspace, businessId: string | null, deadline: number, errors: unknown[]) {
  if (ws.max_sources_per_run <= 0) return 0;
  const cutoff = new Date(Date.now() - ws.cadence_hours * 3600_000).toISOString();
  const { data: sources, error } = await sb
    .from("scan_sources")
    .select("id, business_id, user_id, last_scan_at")
    .eq("workspace_id", ws.workspace_id)
    .eq("is_active", true)
    .or(`last_scan_at.is.null,last_scan_at.lt.${cutoff}`)
    .order("last_scan_at", { ascending: true, nullsFirst: true })
    .limit(ws.max_sources_per_run);
  if (error) {
    errors.push({ stage: "sources", message: error.message });
    return 0;
  }

  let scanned = 0;
  for (const src of sources ?? []) {
    if (Date.now() + CALL_TIMEOUT_MS > deadline) break;
    const effectiveBusiness = src.business_id || businessId;
    if (!effectiveBusiness) {
      errors.push({ stage: "sources", source_id: src.id, message: "no business linked" });
      continue;
    }
    const { data: scanRow, error: scanErr } = await sb
      .from("source_scans")
      .insert({
        source_id: src.id,
        business_id: effectiveBusiness,
        user_id: ws.owner_id,
        workspace_id: ws.workspace_id,
        status: "running",
        scan_phase: "queued",
      })
      .select("id")
      .single();
    if (scanErr || !scanRow) {
      errors.push({ stage: "sources", source_id: src.id, message: scanErr?.message ?? "scan row insert failed" });
      continue;
    }
    const res = await callFunction("scan-source-extract", {
      source_id: src.id,
      scan_id: scanRow.id,
      workspace_id: ws.workspace_id,
      business_id: effectiveBusiness,
      service_actor_user_id: ws.owner_id,
    });
    if (res.ok) {
      scanned++;
    } else {
      const message = String(res.data?.error ?? `HTTP ${res.status}`);
      errors.push({ stage: "sources", source_id: src.id, message });
      await sb.from("source_scans")
        .update({ status: "failed", error_message: message.slice(0, 500), completed_at: new Date().toISOString() })
        .eq("id", scanRow.id)
        .eq("status", "running");
    }
  }
  return scanned;
}

// ── 2. Konkurrentët ───────────────────────────────────────────────────────────
async function rescanCompetitors(sb: Sb, ws: DueWorkspace, deadline: number, errors: unknown[]) {
  if (ws.max_competitors_per_run <= 0) return 0;
  const cutoff = new Date(Date.now() - ws.cadence_hours * 3600_000).toISOString();
  const { data: comps, error } = await sb
    .from("competitors")
    .select("id, last_scanned_at")
    .eq("workspace_id", ws.workspace_id)
    .eq("is_active", true)
    .not("website_url", "is", null)
    .or(`last_scanned_at.is.null,last_scanned_at.lt.${cutoff}`)
    .order("last_scanned_at", { ascending: true, nullsFirst: true })
    .limit(ws.max_competitors_per_run);
  if (error) {
    errors.push({ stage: "competitors", message: error.message });
    return 0;
  }
  let scanned = 0;
  for (const c of comps ?? []) {
    if (Date.now() + CALL_TIMEOUT_MS > deadline) break;
    const res = await callFunction("analyze-competitor", {
      action: "scan_competitor_internal",
      competitor_id: c.id,
      workspace_id: ws.workspace_id,
    });
    if (res.ok) scanned++;
    else errors.push({ stage: "competitors", competitor_id: c.id, message: String(res.data?.error ?? `HTTP ${res.status}`) });
  }
  return scanned;
}

// ── 3–4. Materiali dhe analiza ────────────────────────────────────────────────
async function buildMaterial(sb: Sb, workspaceId: string, messages: AudienceMessage[]) {
  const evidence = new Map<string, Evidence>();
  const lines: string[] = [];
  const since = new Date(Date.now() - AUDIENCE_WINDOW_DAYS * 86400_000).toISOString();

  const { data: insights } = await sb
    .from("scan_insights")
    .select("id, insight_type, title, description")
    .eq("workspace_id", workspaceId)
    .in("insight_type", ["product", "service", "offer", "pricing", "business_info", "social_post", "cta"])
    .order("created_at", { ascending: false })
    .limit(40);
  if (insights?.length) {
    lines.push("## Çfarë ofron biznesi (nga faqet e skanuara)");
    insights.forEach((row: Record<string, string>, i: number) => {
      const key = `I${i + 1}`;
      evidence.set(key, { kind: "insight", id: row.id, label: row.title });
      lines.push(`[${key}] (${row.insight_type}) ${row.title}: ${String(row.description ?? "").slice(0, 300)}`);
    });
  }

  const { data: compScans } = await sb
    .from("competitor_scans")
    .select("id, competitor_id, source_url, content_summary, detected_topics, promotion_signals, scanned_at, competitors(name)")
    .eq("workspace_id", workspaceId)
    .gte("scanned_at", since)
    .order("scanned_at", { ascending: false })
    .limit(15);
  const { data: compAlerts } = await sb
    .from("competitor_alerts")
    .select("id, title, description, alert_type, created_at, competitors(name)")
    .eq("workspace_id", workspaceId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(10);
  if (compScans?.length || compAlerts?.length) {
    lines.push("## Çfarë postojnë / bëjnë konkurrentët");
    (compScans ?? []).forEach((row: Record<string, unknown>, i: number) => {
      const key = `C${i + 1}`;
      const name = (row.competitors as { name?: string } | null)?.name ?? "konkurrent";
      evidence.set(key, { kind: "competitor_scan", id: String(row.id), label: name });
      const topics = Array.isArray(row.detected_topics) ? (row.detected_topics as string[]).join(", ") : "";
      const promos = Array.isArray(row.promotion_signals) ? (row.promotion_signals as string[]).join(", ") : "";
      lines.push(`[${key}] ${name} (${row.source_url ?? ""}): ${String(row.content_summary ?? "").slice(0, 400)}${topics ? ` | Tema: ${topics}` : ""}${promos ? ` | Promocione: ${promos}` : ""}`);
    });
    (compAlerts ?? []).forEach((row: Record<string, unknown>, i: number) => {
      const key = `A${i + 1}`;
      const name = (row.competitors as { name?: string } | null)?.name ?? "konkurrent";
      evidence.set(key, { kind: "competitor_alert", id: String(row.id), label: name });
      lines.push(`[${key}] ${name} – ${row.alert_type}: ${row.title ?? ""} ${String(row.description ?? "").slice(0, 300)}`);
    });
  }

  const toModel = messages.slice(0, MAX_MESSAGES_TO_MODEL);
  if (toModel.length) {
    lines.push("## Çfarë shkruan audienca (mesazhe hyrëse reale, të anonimizuara)");
    toModel.forEach((m, i) => {
      const key = `M${i + 1}`;
      evidence.set(key, { kind: "message", id: m.id, label: m.channel_type, channel: m.channel_type });
      lines.push(`[${key}] (${m.channel_type}) ${redactPersonalData(m.text).slice(0, 280)}`);
    });
  }

  return { evidence, text: lines.join("\n"), counts: { insights: insights?.length ?? 0, competitor: (compScans?.length ?? 0) + (compAlerts?.length ?? 0), messages: toModel.length } };
}

const ANALYSIS_TOOL = {
  type: "function" as const,
  function: {
    name: "scanner_findings",
    description: "Findings and post suggestions grounded only in the supplied material",
    parameters: {
      type: "object",
      properties: {
        offers: {
          type: "array",
          items: {
            type: "object",
            properties: { title: { type: "string" }, summary: { type: "string" }, evidence: { type: "array", items: { type: "string" } } },
            required: ["title", "summary", "evidence"],
          },
        },
        audience_demand: {
          type: "array",
          items: {
            type: "object",
            properties: { topic: { type: "string" }, summary: { type: "string" }, evidence: { type: "array", items: { type: "string" } } },
            required: ["topic", "summary", "evidence"],
          },
        },
        competitor_moves: {
          type: "array",
          items: {
            type: "object",
            properties: { competitor: { type: "string" }, summary: { type: "string" }, evidence: { type: "array", items: { type: "string" } } },
            required: ["competitor", "summary", "evidence"],
          },
        },
        post_suggestions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              caption: { type: "string" },
              hashtags: { type: "array", items: { type: "string" } },
              platform: { type: "string" },
              content_type: { type: "string" },
              rationale: { type: "string" },
              evidence: { type: "array", items: { type: "string" } },
            },
            required: ["title", "caption", "platform", "rationale", "evidence"],
          },
        },
      },
      required: ["offers", "audience_demand", "competitor_moves", "post_suggestions"],
    },
  },
};

function parseToolResult(aiData: Record<string, unknown>): Record<string, unknown> | null {
  // deno-lint-ignore no-explicit-any
  const msg = (aiData as any)?.choices?.[0]?.message;
  const raw = msg?.tool_calls?.[0]?.function?.arguments ?? msg?.content ?? "";
  if (typeof raw === "object" && raw) return raw as Record<string, unknown>;
  const cleaned = String(raw).replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch { /* bie poshtë */ }
    }
    return null;
  }
}

/** Mban vetëm provat që ekzistojnë vërtet në material. */
function validEvidence(keys: unknown, evidence: Map<string, Evidence>): Evidence[] {
  if (!Array.isArray(keys)) return [];
  const out: Evidence[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    const key = String(k).trim().replace(/^\[|\]$/g, "");
    const ev = evidence.get(key);
    if (ev && !seen.has(ev.id)) {
      seen.add(ev.id);
      out.push(ev);
    }
  }
  return out;
}

// ── 5–7. Një workspace ───────────────────────────────────────────────────────
async function processWorkspace(sb: Sb, ws: DueWorkspace, deadline: number) {
  const { data: run, error: runErr } = await sb
    .from("ai_scanner_runs")
    .insert({ workspace_id: ws.workspace_id, user_id: ws.owner_id, plan_key: ws.plan_key, trigger: "cron" })
    .select("id")
    .single();
  if (runErr || !run) return { workspace_id: ws.workspace_id, status: "locked", error: runErr?.message };

  const errors: unknown[] = [];
  const findings: Record<string, unknown> = { notes: [] as string[] };
  let sourcesScanned = 0;
  let competitorsScanned = 0;
  let suggestionsCreated = 0;
  let messagesAnalyzed = 0;
  let status: "completed" | "partial" | "failed" | "skipped" = "completed";

  try {
    const { data: business } = await sb
      .from("business_profiles")
      .select("id, business_name, industry, short_description, target_audience, main_services, language, ai_tone")
      .eq("workspace_id", ws.workspace_id)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    sourcesScanned = await rescanWebsiteSources(sb, ws, business?.id ?? null, deadline, errors);
    competitorsScanned = await rescanCompetitors(sb, ws, deadline, errors);

    const since = new Date(Date.now() - AUDIENCE_WINDOW_DAYS * 86400_000).toISOString();
    const messages = await loadAudienceMessages(sb, ws.workspace_id, since);
    const platforms = await connectedPostablePlatforms(sb, ws.workspace_id);
    const schedules = await loadScheduleSlots(sb, ws.workspace_id);

    // Kur është aktive audienca, sipas kanalit (të dhëna reale, pa AI).
    const channelActivity: Record<string, unknown> = {};
    for (const ch of new Set(messages.map((m) => m.channel_type))) {
      const a = activitySlots(messages, ch);
      channelActivity[ch] = { messages: a.sample, top_slots_utc: a.slots.slice(0, 3).map((s) => ({ dow: s.dow, hour: s.hour, count: s.weight })) };
    }
    findings.channels = { connected_postable: platforms, audience_activity: channelActivity };

    const material = await buildMaterial(sb, ws.workspace_id, messages);
    messagesAnalyzed = material.counts.messages;
    findings.material_counts = material.counts;

    if (!material.text.trim()) {
      status = "skipped";
      (findings.notes as string[]).push(
        "Nuk ka ende përmbajtje të skanuar: shtoni një faqe te Burimet, lidhni Telegram/WhatsApp ose shtoni konkurrentë.",
      );
    } else if (Date.now() + 30_000 > deadline) {
      status = "partial";
      (findings.notes as string[]).push("Koha e kalimit mbaroi para analizës; do vazhdojë në kalimin e ardhshëm.");
    } else {
      const language = business?.language || "sq";
      const allowedPlatforms = platforms.length ? platforms.join(", ") : "(asnjë rrjet i lidhur)";
      const system = [
        "You are the AI Scanner of Pulse AI, analysing a real business's scanned material.",
        "STRICT RULES:",
        "- Use ONLY the material below. Never invent products, prices, competitors, customer requests or statistics.",
        "- Every item MUST list in `evidence` the bracket ids (e.g. I3, M12, C2) of the lines it is based on. Items without evidence will be discarded.",
        "- If the material does not support a section, return an empty array for it.",
        "- audience_demand: group what customers actually ask for or complain about in the M lines.",
        "- competitor_moves: only from C/A lines.",
        `- post_suggestions: at most ${ws.post_suggestions_per_run}; each must answer a real audience demand or promote a real offer from the material. platform must be one of: ${allowedPlatforms}.`,
        `- Write all text in the business language (${language}). Tone: ${business?.ai_tone || "natural, professional"}.`,
        "- Do not include phone numbers, emails or customer names in captions.",
      ].join("\n");
      const user = [
        `Business: ${business?.business_name ?? "(pa emër)"}; industry: ${business?.industry ?? "-"}; audience: ${business?.target_audience ?? "-"}`,
        "",
        material.text,
      ].join("\n");

      const aiRes = await routerChatCompletion(
        {
          model: "google/gemini-2.5-flash",
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          temperature: 0.3,
          // The findings plus 3–5 post drafts need room; reasoning models also
          // spend part of the budget before the answer. 1000 cut the JSON short.
          max_tokens: 4000,
          tools: [ANALYSIS_TOOL],
          tool_choice: { type: "function", function: { name: "scanner_findings" } },
        },
        { workspaceId: ws.workspace_id, userId: ws.owner_id, authHeader: null, taskType: "marketing_copy" },
      );

      if (!aiRes.ok) {
        const t = await aiRes.text();
        errors.push({ stage: "ai", status: aiRes.status, message: t.slice(0, 300) });
        status = "partial";
      } else {
        const parsed = parseToolResult(await aiRes.json());
        if (!parsed) {
          errors.push({ stage: "ai", message: "unparseable AI response" });
          status = "partial";
        } else {
          const keep = <T extends Record<string, unknown>>(items: unknown) =>
            (Array.isArray(items) ? items : [])
              .map((it) => ({ ...(it as T), evidence: validEvidence((it as T)?.evidence, material.evidence) }))
              .filter((it) => it.evidence.length > 0);

          const offers = keep(parsed.offers).slice(0, 10);
          const demand = keep(parsed.audience_demand).slice(0, 10).map((d) => ({
            ...d,
            // numri i përmendjeve llogaritet nga provat, jo nga modeli
            mentions: d.evidence.filter((e) => e.kind === "message").length,
          }));
          const moves = keep(parsed.competitor_moves).slice(0, 10);
          const posts = keep(parsed.post_suggestions).slice(0, ws.post_suggestions_per_run);

          findings.offers = offers;
          findings.audience_demand = demand;
          findings.competitor_moves = moves;
          findings.discarded_without_evidence = {
            offers: (Array.isArray(parsed.offers) ? parsed.offers.length : 0) - offers.length,
            audience_demand: (Array.isArray(parsed.audience_demand) ? parsed.audience_demand.length : 0) - demand.length,
            competitor_moves: (Array.isArray(parsed.competitor_moves) ? parsed.competitor_moves.length : 0) - moves.length,
            post_suggestions: Math.max(0, (Array.isArray(parsed.post_suggestions) ? parsed.post_suggestions.length : 0) - posts.length),
          };

          suggestionsCreated = await savePostSuggestions(sb, ws, run.id, posts, platforms, messages, schedules, errors);
        }
      }
    }

    if (errors.length && status === "completed") status = "partial";
  } catch (e) {
    status = "failed";
    errors.push({ stage: "run", message: e instanceof Error ? e.message : String(e) });
  }

  await sb.from("ai_scanner_runs").update({
    status,
    completed_at: new Date().toISOString(),
    sources_scanned: sourcesScanned,
    competitors_scanned: competitorsScanned,
    messages_analyzed: messagesAnalyzed,
    suggestions_created: suggestionsCreated,
    findings,
    errors,
  }).eq("id", run.id);

  return { workspace_id: ws.workspace_id, status, sources_scanned: sourcesScanned, competitors_scanned: competitorsScanned, suggestions_created: suggestionsCreated, errors: errors.length };
}

async function savePostSuggestions(
  sb: Sb,
  ws: DueWorkspace,
  runId: string,
  // deno-lint-ignore no-explicit-any
  posts: Array<Record<string, any> & { evidence: Evidence[] }>,
  platforms: string[],
  messages: AudienceMessage[],
  schedules: Awaited<ReturnType<typeof loadScheduleSlots>>,
  errors: unknown[],
): Promise<number> {
  if (!posts.length) return 0;

  // Mos përsërit një sugjerim që pret ende vendim (as me fjalë pak të ndryshme)
  // dhe mos e mbush radhën: sugjerimet e vjetra duhen vendosur para se të vijnë të reja.
  const { data: existing } = await sb
    .from("ai_suggested_actions")
    .select("title, action_payload")
    .eq("workspace_id", ws.workspace_id)
    .eq("action_type", "suggest_post")
    .eq("source_signal", "ai-scanner")
    .eq("status", "pending")
    .gte("created_at", new Date(Date.now() - 14 * 86400_000).toISOString());
  const pending = (existing ?? []) as Array<{ title: string; action_payload: { recommended_at?: string | null } | null }>;
  if (pending.length >= MAX_PENDING_SCANNER_POSTS) {
    console.log(`ai-scanner: ${ws.workspace_id} ka ${pending.length} sugjerime në pritje; nuk krijohen të reja.`);
    return 0;
  }
  const seenTitles = pending.map((r) => r.title);

  const now = new Date();
  // Orët që sugjerimet në pritje i kanë zënë tashmë, që të reja të mos bien mbi to.
  const taken = new Set<string>(
    pending.map((r) => r.action_payload?.recommended_at).filter((v): v is string => typeof v === "string"),
  );
  const rows = [];
  for (const p of posts) {
    const title = String(p.title ?? "").trim().slice(0, 200);
    const caption = String(p.caption ?? "").trim();
    if (!title || !caption || seenTitles.some((t) => isNearDuplicateTitle(t, title))) continue;
    seenTitles.push(title);

    const requested = String(p.platform ?? "").toLowerCase().replace(/^x$/, "twitter");
    const platform = platforms.includes(requested) ? requested : busiestPlatform(platforms, messages);
    const slot = platform
      ? recommendSlot({ platform, schedules, messages, now, taken })
      : { recommended_at: null, basis: "no_data" as const, sample_size: 0, slot: null };

    const messageEvidence = p.evidence.filter((e) => e.kind === "message").length;
    rows.push({
      workspace_id: ws.workspace_id,
      user_id: ws.owner_id,
      action_type: "suggest_post",
      title,
      description: caption,
      // besueshmëria nga numri i provave reale, jo nga modeli
      confidence: Math.min(90, 40 + 10 * p.evidence.length),
      impact_estimate: messageEvidence >= 3 ? "High" : "Medium",
      status: "pending",
      source_signal: "ai-scanner",
      action_payload: {
        focus: "posts",
        scanner_run_id: runId,
        platform,
        platform_basis: platform ? (platform === requested ? "connected_channel" : "busiest_connected_channel") : "no_connected_channel",
        recommended_at: slot.recommended_at,
        time_basis: slot.basis,
        time_sample_size: slot.sample_size,
        caption,
        hashtags: Array.isArray(p.hashtags) ? p.hashtags.map((h: unknown) => String(h).replace(/^#/, "")).slice(0, 8) : [],
        content_type: p.content_type ? String(p.content_type) : null,
        rationale: p.rationale ? String(p.rationale).slice(0, 500) : null,
        evidence: p.evidence,
      },
    });
  }
  if (!rows.length) return 0;
  const { error } = await sb.from("ai_suggested_actions").insert(rows);
  if (error) {
    errors.push({ stage: "suggestions", message: error.message });
    return 0;
  }
  return rows.length;
}

/** Një kalim i skanerit: merr workspace-et që e kanë radhën dhe i përpunon. */
export async function runScannerTick(req: Request, body: Record<string, unknown>): Promise<Response> {
  const fail = requireCronAuth(req);
  if (fail) return new Response(fail.body, { status: fail.status, headers: { "Content-Type": "application/json" } });

  const started = Date.now();
  const deadline = started + INVOCATION_BUDGET_MS;
  const sb = createClient(SUPABASE_URL, getServiceKey() ?? "", { auth: { persistSession: false } });

  try {
    const limit = Math.max(1, Math.min(10, Number(body?.limit) || 3));

    await sb.rpc("ai_scanner_release_stale_runs");
    const { data: due, error } = await sb.rpc("ai_scanner_due_workspaces", { _limit: limit });
    if (error) throw error;

    const results = [];
    for (const ws of (due ?? []) as DueWorkspace[]) {
      if (Date.now() + 45_000 > deadline) break; // mos nis një workspace pa kohë për ta mbaruar
      results.push(await processWorkspace(sb, ws, deadline));
    }
    return json({ ok: true, due: due?.length ?? 0, processed: results.length, results, duration_ms: Date.now() - started });
  } catch (e) {
    console.error("ai-scanner tick error:", e);
    return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  }
}
