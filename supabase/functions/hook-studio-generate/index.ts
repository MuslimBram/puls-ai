// Hook Studio — free generator for viral hooks, a 30-day script calendar and
// competitor hook rewrites. Every result is saved to the caller's own history
// (public.hook_studio_generations, RLS: owner only).
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { routerChatCompletion } from "../_shared/router-chat-compat.ts";
import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { getServiceKey } from "../_shared/admin-client.ts";
import { sanitizeText } from "../_shared/sanitize.ts";

const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: false });
const DAILY_LIMIT = 20;
const MODEL = "google/gemini-3-flash-preview";

type Mode = "hooks" | "calendar" | "competitor";
type Lang = "en" | "sq";

const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...getCors(req), "Content-Type": "application/json" },
  });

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

  const context = [
    `Niche: ${niche || "general"}`,
    topic && `Content focus: ${topic}`,
    subniches.length ? `Sub-niches: ${subniches.join(", ")}` : "",
    story && `Creator story / social proof (use only this, do not invent): ${story}`,
    tone && `Tone: ${tone}`,
  ].filter(Boolean).join("\n");

  if (mode === "hooks") {
    return {
      cleanInput: { niche, topic, story, tone },
      user: `${context}\n\nGenerate 15 hooks.`,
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
          },
          required: ["hooks"],
          additionalProperties: false,
        },
      },
      maxTokens: 4000,
    };
  }

  if (mode === "calendar") {
    return {
      cleanInput: { niche, subniches, story, tone },
      user: `${context}\n\nCreate a 30-day content calendar: 14 educational, 8 storytelling, 8 hyper-educational videos, spread evenly across the sub-niches. Each script 60-110 words, spoken style, ready to film.`,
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
                },
                required: ["day", "category", "subniche", "hook", "script", "visual_notes", "cta"],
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

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", getServiceKey() ?? "", {
      auth: { persistSession: false },
    });

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json(req, { error: "Not authenticated" }, 401);
    const { data: userData, error: userError } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));
    if (userError || !userData.user) return json(req, { error: "Not authenticated" }, 401);
    const userId = userData.user.id;

    const body = await req.json().catch(() => ({}));
    const mode = body?.mode as Mode;
    if (!["hooks", "calendar", "competitor"].includes(mode)) return json(req, { error: "Invalid mode" }, 400);
    const lang: Lang = body?.language === "sq" ? "sq" : "en";
    const input = (body?.input && typeof body.input === "object") ? body.input as Record<string, unknown> : {};

    if (!clean(input.niche, 120)) return json(req, { error: "niche_required" }, 400);
    if (mode === "competitor" && !clean(input.competitor, 2000)) return json(req, { error: "competitor_required" }, 400);

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count } = await supabase
      .from("hook_studio_generations")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since);
    if ((count ?? 0) >= DAILY_LIMIT) return json(req, { error: "daily_limit", limit: DAILY_LIMIT }, 429);

    const spec = buildRequest(mode, input, lang);
    const aiRes = await routerChatCompletion({
      model: MODEL,
      max_tokens: spec.maxTokens,
      temperature: 0.8,
      messages: [
        { role: "system", content: `${BASE_RULES}\n- ${languageRule(lang)}` },
        { role: "user", content: spec.user },
      ],
      tools: [{ type: "function", function: { name: spec.tool.name, description: "Return the result", parameters: spec.tool.parameters } }],
      tool_choice: { type: "function", function: { name: spec.tool.name } },
    // Internal system mode: Hook Studio is free for every signed-in user, including
    // those with no workspace or package (ai-router would refuse them with 403).
    // The user is already verified above and capped at DAILY_LIMIT per 24h.
    }, { userId, taskType: "marketing_copy", allowInternalNoWorkspace: true });

    if (!aiRes.ok) {
      if (aiRes.status === 429) return json(req, { error: "rate_limited" }, 429);
      if (aiRes.status === 402) return json(req, { error: "ai_credits" }, 402);
      throw new Error("AI generation failed");
    }

    const aiData = await aiRes.json();
    const args = aiData.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
    if (!args) throw new Error("Empty AI response");
    const output = typeof args === "string" ? JSON.parse(args) : args;

    const { data: saved, error: saveError } = await supabase
      .from("hook_studio_generations")
      .insert({ user_id: userId, mode, language: lang, input: spec.cleanInput, output })
      .select("id, mode, language, input, output, created_at")
      .single();
    if (saveError) throw new Error(`save failed: ${saveError.message}`);

    return json(req, { success: true, generation: saved, remaining: Math.max(0, DAILY_LIMIT - (count ?? 0) - 1) });
  } catch (error) {
    console.error("hook-studio-generate error:", error);
    return json(req, { error: error instanceof Error ? error.message : "Unknown error" }, 500);
  }
});
