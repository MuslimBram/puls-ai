// SEO Pulse — free weekly Google Search Console report, served by seo-audit
// (body.action starts with "gsc_"). Pulse reads Search Console through its own
// service account (secret GSC_SERVICE_ACCOUNT_JSON); each business adds that
// account's email as a user of its Search Console property. Read-only scope.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { getServiceKey } from "../_shared/admin-client.ts";

type Lang = "en" | "sq";
type Row = { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number };

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const API = "https://www.googleapis.com/webmasters/v3";
const MIN_REFRESH_HOURS = 6;

class PulseError extends Error {
  constructor(public code: string, public status = 400) {
    super(code);
  }
}

function serviceAccount(): { client_email: string; private_key: string } | null {
  const raw = Deno.env.get("GSC_SERVICE_ACCOUNT_JSON");
  if (!raw) return null;
  try {
    const key = JSON.parse(raw);
    return key?.client_email && key?.private_key ? key : null;
  } catch {
    return null;
  }
}

async function googleToken(): Promise<string> {
  const key = serviceAccount();
  if (!key) throw new PulseError("not_configured", 503);
  const now = Math.floor(Date.now() / 1000);
  const enc = (obj: unknown) =>
    btoa(JSON.stringify(obj)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const signingInput = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({
    iss: key.client_email, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", exp: now + 3600, iat: now,
  })}`;
  const pem = key.private_key.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s/g, "");
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)).buffer as ArrayBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, new TextEncoder().encode(signingInput));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${signingInput}.${sigB64}` }),
  });
  const data = await res.json().catch(() => ({})) as { access_token?: string };
  if (!res.ok || !data.access_token) throw new PulseError("google_auth_failed", 502);
  return data.access_token;
}

async function gsc<T>(token: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 403 || res.status === 401) {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string; errors?: Array<{ reason?: string }>; details?: Array<{ reason?: string }> } };
    const reasons = [...(err.error?.errors ?? []), ...(err.error?.details ?? [])].map((e) => e.reason ?? "");
    console.error("seo-pulse google 403:", reasons.join(","), (err.error?.message ?? "").slice(0, 200));
    if (reasons.some((r) => r === "accessNotConfigured" || r === "SERVICE_DISABLED")) throw new PulseError("api_disabled", 503);
    throw new PulseError("no_access", 403);
  }
  if (res.status === 404) throw new PulseError("site_not_found", 404);
  if (!res.ok) throw new PulseError("google_error", 502);
  return await res.json() as T;
}

/** "example.com", "https://example.com/x" or "sc-domain:example.com" → candidates to try. */
function candidates(input: string): string[] {
  const raw = input.trim();
  if (raw.startsWith("sc-domain:")) return [raw.toLowerCase()];
  let host = raw.replace(/^https?:\/\//i, "").split(/[/?#]/)[0].toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new PulseError("invalid_site");
  const bare = host.replace(/^www\./, "");
  const list = [`sc-domain:${bare}`, `https://${host}/`, `https://www.${bare}/`, `https://${bare}/`, `http://${host}/`];
  return [...new Set(list)];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
function weekStart(now = new Date()): string {
  const day = (now.getUTCDay() + 6) % 7; // Monday = 0
  return iso(addDays(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())), -day));
}

function sum(rows: Row[]) {
  const clicks = rows.reduce((s, r) => s + r.clicks, 0);
  const impressions = rows.reduce((s, r) => s + r.impressions, 0);
  const position = impressions ? rows.reduce((s, r) => s + r.position * r.impressions, 0) / impressions : 0;
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position };
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** One AI call through ai-router (guarded internal mode keeps provider failover, no workspace needed). */
async function askRouter(system: string, user: string, userId: string): Promise<string> {
  const secret = Deno.env.get("INTERNAL_WEBHOOK_SECRET");
  if (!secret) throw new Error("internal secret missing");
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/ai-router`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: ["Bearer", getServiceKey()].join(" "),
      "x-internal-secret": secret,
    },
    body: JSON.stringify({
      task_type: "balanced",
      messages: [{ role: "user", content: user }],
      system_prompt: system,
      max_tokens: 2500,
      user_id: userId,
      internal_system_task: true,
    }),
  });
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) throw new Error(`ai-router ${res.status}`);
  return String(data.response ?? data.content ?? data.text ?? "");
}

function parseJsonLoose(text: string): unknown {
  const t = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try { return JSON.parse(t); } catch (first) {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a !== -1 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw first;
  }
}

async function buildReport(site: string, lang: Lang, userId: string) {
  const token = await googleToken();
  const end = addDays(new Date(), -2);
  const start = addDays(end, -6);
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -6);
  const enc = encodeURIComponent(site);
  const q = (s: Date, e: Date, dimensions: string[], rowLimit: number) =>
    gsc<{ rows?: Row[] }>(token, `/sites/${enc}/searchAnalytics/query`, {
      startDate: iso(s), endDate: iso(e), dimensions, rowLimit, dataState: "all",
    }).then((r) => r.rows ?? []);

  const [days, prevDays, queries, prevQueries, pages, sitemaps] = await Promise.all([
    q(start, end, ["date"], 10),
    q(prevStart, prevEnd, ["date"], 10),
    q(start, end, ["query"], 250),
    q(prevStart, prevEnd, ["query"], 250),
    q(start, end, ["page"], 50),
    gsc<{ sitemap?: Array<Record<string, unknown>> }>(token, `/sites/${enc}/sitemaps`).then((r) => r.sitemap ?? []).catch(() => []),
  ]);

  const totals = sum(days);
  const prevTotals = sum(prevDays);
  const prevByQuery = new Map(prevQueries.map((r) => [r.keys?.[0] ?? "", r]));
  const shape = (r: Row) => ({
    query: r.keys?.[0] ?? "",
    clicks: r.clicks,
    impressions: r.impressions,
    ctr: round(r.ctr * 100),
    position: round(r.position),
    prev_clicks: prevByQuery.get(r.keys?.[0] ?? "")?.clicks ?? 0,
  });

  const topQueries = [...queries].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 15).map(shape);
  const opportunities = queries
    .filter((r) => r.impressions >= 30 && r.ctr < 0.02 && r.position <= 20)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 10)
    .map(shape);
  const drops = prevQueries
    .map((p) => {
      const now = queries.find((r) => r.keys?.[0] === p.keys?.[0]);
      return { query: p.keys?.[0] ?? "", prev_clicks: p.clicks, clicks: now?.clicks ?? 0 };
    })
    .filter((d) => d.prev_clicks >= 3 && d.clicks < d.prev_clicks * 0.6)
    .sort((a, b) => (b.prev_clicks - b.clicks) - (a.prev_clicks - a.clicks))
    .slice(0, 8);
  const topPages = [...pages].sort((a, b) => b.clicks - a.clicks).slice(0, 10).map((r) => ({
    page: r.keys?.[0] ?? "", clicks: r.clicks, impressions: r.impressions, ctr: round(r.ctr * 100), position: round(r.position),
  }));
  const sitemapRows = sitemaps.slice(0, 10).map((s) => ({
    path: String(s.path ?? ""),
    last_downloaded: s.lastDownloaded ? String(s.lastDownloaded) : null,
    errors: Number(s.errors ?? 0),
    warnings: Number(s.warnings ?? 0),
    is_pending: Boolean(s.isPending),
  }));

  const data = {
    site,
    period: { start: iso(start), end: iso(end), prev_start: iso(prevStart), prev_end: iso(prevEnd) },
    totals: { clicks: totals.clicks, impressions: totals.impressions, ctr: round(totals.ctr * 100, 2), position: round(totals.position) },
    prev_totals: { clicks: prevTotals.clicks, impressions: prevTotals.impressions, ctr: round(prevTotals.ctr * 100, 2), position: round(prevTotals.position) },
    top_queries: topQueries,
    opportunities,
    drops,
    top_pages: topPages,
    sitemaps: sitemapRows,
  };

  let ai: unknown = null;
  if (totals.impressions > 0) {
    const language = lang === "sq"
      ? "Write in standard Albanian (gjuha standarde shqipe) with all diacritics (ë, ç). Keep search queries exactly as given."
      : "Write in clear, plain English. Keep search queries exactly as given.";
    try {
      const schema = {
        type: "object",
        properties: {
          summary: { type: "string", description: "3-4 sentences: what changed this week and why it matters" },
          actions: {
            type: "array",
            description: "3 to 5 concrete actions for this week, most important first",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                detail: { type: "string" },
                priority: { type: "string", enum: ["high", "medium", "low"] },
              },
              required: ["title", "detail", "priority"],
            },
          },
          title_ideas: {
            type: "array",
            description: "Up to 5 better page titles (50-60 chars) and meta descriptions (140-155 chars) for the low-CTR opportunities",
            items: {
              type: "object",
              properties: { query: { type: "string" }, title: { type: "string" }, description: { type: "string" } },
              required: ["query", "title", "description"],
            },
          },
        },
        required: ["summary", "actions", "title_ideas"],
      };
      const text = await askRouter(
        `You are an SEO coach for small businesses. You read one week of Google Search Console data and explain it to a business owner with no SEO background. Use only the numbers given; never invent data. ${language}\n\nReturn ONLY a valid JSON object matching this schema: ${JSON.stringify(schema)}. No markdown, no extra text.`,
        `Weekly Search Console data:\n${JSON.stringify(data)}`,
        userId,
      );
      ai = parseJsonLoose(text);
    } catch (e) {
      console.error("seo-pulse ai error:", e);
    }
  }

  return { ...data, ai, generated_at: new Date().toISOString() };
}

export async function handleSeoPulse(
  body: Record<string, unknown>,
  userId: string,
  admin: SupabaseClient,
): Promise<{ status: number; body: unknown }> {
  try {
    const action = String(body.action);
    const lang: Lang = body.language === "sq" ? "sq" : "en";

    if (action === "gsc_status") {
      const key = serviceAccount();
      return { status: 200, body: { configured: !!key, service_email: key?.client_email ?? null } };
    }

    if (action === "gsc_connect") {
      const input = typeof body.site === "string" ? body.site.slice(0, 300) : "";
      if (!input.trim()) throw new PulseError("invalid_site");
      const token = await googleToken();
      let found: { siteUrl: string; permissionLevel?: string } | null = null;
      for (const url of candidates(input)) {
        try {
          const site = await gsc<{ siteUrl: string; permissionLevel?: string }>(token, `/sites/${encodeURIComponent(url)}`);
          if (site.permissionLevel && site.permissionLevel !== "siteUnverifiedUser") { found = site; break; }
        } catch (e) {
          if (!(e instanceof PulseError) || !["no_access", "site_not_found"].includes(e.code)) throw e;
        }
      }
      if (!found) throw new PulseError("no_access", 403);
      const { data: existing } = await admin.from("seo_pulse_sites").select("site_url").eq("user_id", userId).maybeSingle();
      if (existing && existing.site_url !== found.siteUrl) {
        await admin.from("seo_pulse_reports").delete().eq("user_id", userId);
      }
      const { error } = await admin.from("seo_pulse_sites").upsert({
        user_id: userId,
        site_url: found.siteUrl,
        permission_level: found.permissionLevel ?? null,
        verified_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
      if (error) throw new Error(`save failed: ${error.message}`);
      return { status: 200, body: { success: true, site_url: found.siteUrl } };
    }

    if (action === "gsc_disconnect") {
      await admin.from("seo_pulse_reports").delete().eq("user_id", userId);
      await admin.from("seo_pulse_sites").delete().eq("user_id", userId);
      return { status: 200, body: { success: true } };
    }

    if (action === "gsc_report") {
      const { data: site } = await admin.from("seo_pulse_sites").select("site_url").eq("user_id", userId).maybeSingle();
      if (!site) throw new PulseError("not_connected", 400);
      const week = weekStart();
      const { data: existing } = await admin.from("seo_pulse_reports")
        .select("id, site_url, week_start, language, report, created_at")
        .eq("user_id", userId).eq("site_url", site.site_url).eq("week_start", week).eq("language", lang)
        .maybeSingle();
      const fresh = existing && Date.now() - new Date(existing.created_at).getTime() < MIN_REFRESH_HOURS * 3_600_000;
      if (existing && (!body.force || fresh)) {
        return { status: 200, body: { success: true, report: existing, refreshed: false } };
      }
      const report = await buildReport(site.site_url, lang, userId);
      const { data: saved, error } = await admin.from("seo_pulse_reports").upsert({
        user_id: userId, site_url: site.site_url, week_start: week, language: lang, report, created_at: new Date().toISOString(),
      }, { onConflict: "user_id,site_url,week_start,language" })
        .select("id, site_url, week_start, language, report, created_at").single();
      if (error) throw new Error(`save failed: ${error.message}`);
      return { status: 200, body: { success: true, report: saved, refreshed: true } };
    }

    throw new PulseError("invalid_action");
  } catch (e) {
    if (e instanceof PulseError) return { status: e.status, body: { error: e.code } };
    console.error("seo-pulse error:", e);
    return { status: 500, body: { error: "generic" } };
  }
}
