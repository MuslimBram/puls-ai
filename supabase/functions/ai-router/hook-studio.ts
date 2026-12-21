// Hook Studio — runs inside ai-router (body.hook_studio === true).
// Free generator for viral hooks, a 30-day script calendar and competitor hook
// rewrites. Every result is saved to the caller's own history
// (public.hook_studio_generations, RLS: owner only). The AI call goes back
// through ai-router in guarded internal mode, so it gets the same provider
// failover and works for users with no workspace or package.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { getServiceKey } from "../_shared/admin-client.ts";

const FIRST_PARTY_ORIGINS = new Set<string>([
  "https://pulse-bos.com",
  "https://www.pulse-bos.com",
  "https://alfis.re",
  "https://www.alfis.re",
  "https://kohablerjeve.top",
  "https://www.kohablerjeve.top",
]);

/** Echo a first-party browser origin; empty for anything else (base CORS stays). */
export function hookStudioCors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  let ok = FIRST_PARTY_ORIGINS.has(origin);
  if (!ok) {
    try {
      const u = new URL(origin);
      ok = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    } catch { ok = false; }
  }
  return ok ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : {};
}

function stripHtml(input: string): string {
  return input.replace(/<[^>]*>/g, "");
}
function sanitizeText(input: string, maxLength: number): string {
  return stripHtml(input).substring(0, maxLength).trim();
}

function parseJsonLoose(text: string): unknown {
  const t = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try { return JSON.parse(t); } catch (first) {
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start !== -1 && end > start) return JSON.parse(t.slice(start, end + 1));
    throw first;
  }
}

const DAILY_LIMIT = 20;

type Mode = "hooks" | "calendar" | "competitor" | "script";
type Lang = "en" | "sq";

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? sanitizeText(value, max).trim() : "";
}

function languageRule(lang: Lang): string {
  return lang === "sq"
    ? "Write every hook, script, note and CTA in standard Albanian (gjuha standarde shqipe) with correct spelling and all diacritics (ë, ç). Keep platform terms like Reels, CTA, follow in English only where Albanian creators normally do."
    : "Write everything in clear, natural English.";
}

const BASE_RULES = `You are a senior short-form video strategist (Instagram Reels, TikTok, YouTube Shorts).
Rules:
- Hooks must work in the first 2 seconds: specific, concrete, curiosity-driven, no clickbait lies.
- No medical, financial or legal promises; no fake numbers or invented testimonials. Use the creator's own story only as given.
- Vary hook formulas (contrarian take, mistake, story loop, specificity, curiosity gap, loss aversion, before/after, myth-busting, list, question).`;

function buildRequest(mode: Mode, input: Record<string, unknown>, lang: Lang) {
  const niche = clean(input.niche, 120);
  const topic = clean(input.topic, 300);
  const story = clean(input.story, 1200);
  const tone = clean(input.tone, 120);
  const subniches = Array.isArray(input.subniches)
    ? input.subniches.map((s) => clean(s, 80)).filter(Boolean).slice(0, 5)
    : [];
  const competitor = clean(input.competitor, 2000);
  const hook = clean(input.hook, 300);
  const keyword = clean(input.keyword, 30).replace(/\s+/g, "").toUpperCase();
  const leadMagnet = clean(input.lead_magnet, 200);
  // "My voice": up to 3 of the creator's own captions or scripts. Used to match
  // style only; history stores how many were used, not the text.
  const voice = Array.isArray(input.voice)
    ? input.voice.map((v) => clean(v, 1500)).filter((v) => v.length >= 20).slice(0, 3)
    : [];
  const voiceBlock = voice.length
    ? `\nCreator's own past writing (match vocabulary, sentence length, rhythm and attitude; never reuse its topics, facts or phrases):\n${voice.map((v, i) => `[${i + 1}] """${v}"""`).join("\n")}`
    : "";
  const context = [
    `Niche: ${niche || "general"}`,
    topic && `Content focus: ${topic}`,
    subniches.length ? `Sub-niches: ${subniches.join(", ")}` : "",
    story && `Creator story / social proof (use only this, do not invent): ${story}`,
    tone && `Tone: ${tone}`,
  ].filter(Boolean).join("\n") + voiceBlock;

  if (mode === "script") {
    const cta = keyword
      ? `ask viewers to comment "${keyword}"${leadMagnet ? ` to get ${leadMagnet}` : ""}`
      : "one clear action (follow, save or comment)";
    return {
      cleanInput: { niche, hook, keyword, lead_magnet: leadMagnet, story, tone, voice_samples: voice.length },
      user: `${context}\n\nChosen hook: "${hook}"\n\nWrite a 30-45 second spoken script (about 80-110 words) from this hook in 5 parts:
1. hook: the chosen hook, kept or lightly tightened.
2. clarify: say plainly what the video is about and who it is for.
3. proof: why the viewer should believe it, using only the creator story given; if none is given, use a concrete example or reasoning, never invented numbers or results.
4. twist: the unexpected insight or the step most people miss.
5. cta: ${cta}.
Spoken style, short sentences, no jargon, no emojis. "full" is the 5 parts joined as one text to read aloud. Then write "short": the same script about 20% shorter, keeping the 5 parts and every number.`,
      tool: {
        name: "save_script",
        parameters: {
          type: "object",
          properties: {
            parts: {
              type: "object",
              properties: {
                hook: { type: "string" }, clarify: { type: "string" }, proof: { type: "string" },
                twist: { type: "string" }, cta: { type: "string" },
              },
              required: ["hook", "clarify", "proof", "twist", "cta"],
              additionalProperties: false,
            },
            full: { type: "string" },
            short: { type: "string", description: "About 20% shorter version" },
          },
          required: ["parts", "full", "short"],
          additionalProperties: false,
        },
      },
      maxTokens: 2500,
    };
  }

  if (mode === "hooks") {
    return {
      cleanInput: { niche, topic, story, tone, voice_samples: voice.length },
      user: `${context}\n\nGenerate 15 hooks. Then pick the 3 strongest in "top3": their 1-based position in the list and one sentence on why.`,
      tool: {
        name: "save_hooks",
        parameters: {
          type: "object",
          properties: {
            hooks: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  text: { type: "string" },
                  formula: { type: "string", description: "Hook formula name" },
                  why: { type: "string", description: "One sentence: why it stops the scroll" },
                },
                required: ["text", "formula", "why"],
                additionalProperties: false,
              },
            },
            top3: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  index: { type: "integer", description: "1-based position in hooks" },
                  reason: { type: "string" },
                },
                required: ["index", "reason"],
                additionalProperties: false,
              },
            },
          },
          required: ["hooks", "top3"],
          additionalProperties: false,
        },
      },
      maxTokens: 4000,
    };
  }

  if (mode === "calendar") {
    return {
      cleanInput: { niche, subniches, story, tone, voice_samples: voice.length },
      user: `${context}\n\nCreate a 30-day content calendar: 14 educational, 8 storytelling, 8 hyper-educational videos, spread evenly across the sub-niches. Each script 60-110 words, spoken style, ready to film. Give each day a short comment keyword (one word, capitals) that viewers comment to get a related free resource, and make the CTA ask for it. Do not repeat a keyword.`,
      tool: {
        name: "save_calendar",
        parameters: {
          type: "object",
          properties: {
            days: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  day: { type: "integer" },
                  category: { type: "string", enum: ["educational", "storytelling", "hyper-educational"] },
                  subniche: { type: "string" },
                  hook: { type: "string" },
                  script: { type: "string" },
                  visual_notes: { type: "string" },
                  cta: { type: "string" },
                  comment_keyword: { type: "string" },
                },
                required: ["day", "category", "subniche", "hook", "script", "visual_notes", "cta", "comment_keyword"],
                additionalProperties: false,
              },
            },
          },
          required: ["days"],
          additionalProperties: false,
        },
      },
      maxTokens: 16000,
    };
  }

  return {
    cleanInput: { niche, competitor },
    user: `${context}\n\nCompetitor hook or script:\n"""${competitor}"""\n\nExplain briefly why it works, then write 6 original rewrites for this creator. Do not copy phrases.`,
    tool: {
      name: "save_rewrites",
      parameters: {
        type: "object",
        properties: {
          analysis: { type: "string", description: "2-3 sentences on why the original works" },
          rewrites: {
            type: "array",
            items: {
              type: "object",
              properties: {
                text: { type: "string" },
                angle: { type: "string" },
              },
              required: ["text", "angle"],
              additionalProperties: false,
            },
          },
        },
        required: ["analysis", "rewrites"],
        additionalProperties: false,
      },
    },
    maxTokens: 3000,
  };
}

async function callRouter(system: string, user: string, maxTokens: number, userId: string, authHeader: string): Promise<string> {
  const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/ai-router`;
  const secret = Deno.env.get("INTERNAL_WEBHOOK_SECRET");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const payload: Record<string, unknown> = {
    task_type: "marketing_copy",
    messages: [{ role: "user", content: user }],
    system_prompt: system,
    max_tokens: maxTokens,
    user_id: userId,
  };
  if (secret) {
    headers.Authorization = ["Bearer", getServiceKey()].join(" ");
    headers["x-internal-secret"] = secret;
    payload.internal_system_task = true;
  } else {
    headers.Authorization = authHeader;
  }
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload) });
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) {
    const err = new Error(`ai-router ${res.status}: ${String(data.error ?? "")}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return String(data.response ?? data.content ?? data.text ?? "");
}

export async function handleHookStudio(
  req: Request,
  body: Record<string, unknown>,
  userId: string,
  supabase: SupabaseClient,
  baseCors: Record<string, string>,
): Promise<Response> {
  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), {
      status,
      headers: { ...baseCors, ...hookStudioCors(req), "Content-Type": "application/json" },
    });

  try {
    const mode = body.mode as Mode;
    if (!["hooks", "calendar", "competitor", "script"].includes(mode)) return json({ error: "Invalid mode" }, 400);
    const lang: Lang = body.language === "sq" ? "sq" : "en";
    const input = (body.input && typeof body.input === "object") ? body.input as Record<string, unknown> : {};

    if (!clean(input.niche, 120)) return json({ error: "niche_required" }, 400);
    if (mode === "competitor" && !clean(input.competitor, 2000)) return json({ error: "competitor_required" }, 400);
    if (mode === "script" && !clean(input.hook, 300)) return json({ error: "hook_required" }, 400);

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count } = await supabase
      .from("hook_studio_generations")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since);
    if ((count ?? 0) >= DAILY_LIMIT) return json({ error: "daily_limit", limit: DAILY_LIMIT }, 429);

    const spec = buildRequest(mode, input, lang);
    const system = [
      BASE_RULES,
      `- ${languageRule(lang)}`,
      "",
      `Return ONLY a valid JSON object for function "${spec.tool.name}".`,
      `JSON schema: ${JSON.stringify(spec.tool.parameters)}`,
      "Do not wrap the JSON in markdown or add explanatory text.",
    ].join("\n");

    let text: string;
    try {
      text = await callRouter(system, spec.user, spec.maxTokens, userId, req.headers.get("Authorization") ?? "");
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 429) return json({ error: "rate_limited" }, 429);
      if (status === 402) return json({ error: "ai_credits" }, 402);
      throw e;
    }

    const output = parseJsonLoose(text);
    if (!output || typeof output !== "object" || Array.isArray(output)) throw new Error("Empty AI response");

    const { data: saved, error: saveError } = await supabase
      .from("hook_studio_generations")
      .insert({ user_id: userId, mode, language: lang, input: spec.cleanInput, output })
      .select("id, mode, language, input, output, created_at")
      .single();
    if (saveError) throw new Error(`save failed: ${saveError.message}`);

    return json({ success: true, generation: saved, remaining: Math.max(0, DAILY_LIMIT - (count ?? 0) - 1) });
  } catch (error) {
    console.error("hook-studio error:", error);
    return json({ error: "generic" }, 500);
  }
}
