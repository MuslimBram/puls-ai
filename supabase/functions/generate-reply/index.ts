import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { roleCharter } from "../_shared/ai-roles.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { routerChatCompletion } from "../_shared/router-chat-compat.ts";

import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { staffRolesOf } from "../_shared/platform-roles.ts";
import { resolveAiReplyLimit, resolvePlanKey } from "../_shared/plan-limits.ts";
import { getServiceKey } from "../_shared/admin-client.ts";

const ALLOW_ANY_ORIGIN = false;
const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: ALLOW_ANY_ORIGIN });

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 30;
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

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });

  const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(clientIp)) {
    return new Response(JSON.stringify({ error: "Too many requests" }), {
      status: 429, headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  }

  try {
    const {
      message,
      senderName,
      channelType,
      keywords,
      tone,
      template,
      user_id,
      workspace_id,
      business_id,
    } = await req.json();
    if (!message || typeof message !== "string") throw new Error("message is required");
    if (!user_id) throw new Error("user_id is required");
    if (!business_id) throw new Error("business_id is required");

    if (message.length > 5000) {
      return new Response(JSON.stringify({ error: "Message too long" }), {
        status: 400, headers: { ...getCors(req), "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      getServiceKey()!,
    );

    const [{ data: sub }, { data: roleRows }] = await Promise.all([
      supabase
        .from("subscriptions")
        .select("plan, ai_replies_today, ai_replies_reset_at, subscription_status, grace_period_end, trial_end")
        .eq("user_id", user_id)
        .maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", user_id),
    ]);

    const roles = (roleRows || []).map((r: { role: string }) => r.role);
    // FAZA 1A: platform staff only. `business_owner` is held by every user.
    const hasPrivilegedBypass = staffRolesOf(roles).length > 0;

    // FAZA 1A: plan and limit come from pricing_settings. The table that used
    // to live here said 20/100/500 while the catalogue said 25/75/200, so an
    // operator changing a limit in the admin panel had no effect on this path.
    const plan = hasPrivilegedBypass ? "enterprise" : resolvePlanKey(sub);
    const limit = hasPrivilegedBypass ? -1 : await resolveAiReplyLimit(supabase, plan);

    const resetAt = sub?.ai_replies_reset_at ? new Date(sub.ai_replies_reset_at) : new Date(0);
    const now = new Date();
    const hoursSinceReset = (now.getTime() - resetAt.getTime()) / (1000 * 60 * 60);
    const currentUsed = hoursSinceReset >= 24 ? 0 : (sub?.ai_replies_today || 0);

    if (limit !== -1 && currentUsed >= limit) {
      return new Response(JSON.stringify({
        error: `Daily AI reply limit reached (${currentUsed}/${limit}). Upgrade your plan.`,
        limit_reached: true,
      }), { status: 429, headers: { ...getCors(req), "Content-Type": "application/json" } });
    }

    const businessQuery = supabase
      .from("business_profiles")
      .select("id, business_name, industry, main_services, language, ai_tone, short_description, target_audience, workspace_id, user_id")
      .eq("id", business_id)
      .eq("user_id", user_id);

    const { data: businessProfile, error: businessError } = workspace_id
      ? await businessQuery.eq("workspace_id", workspace_id).maybeSingle()
      : await businessQuery.maybeSingle();

    if (businessError) throw businessError;
    if (!businessProfile) throw new Error("Business context not found for this reply");

    const { data: kbChunks, error: kbError } = await supabase
      .from("knowledge_chunks")
      .select("content, summary, topic_tags, content_type, page_title")
      .eq("user_id", user_id)
      .eq("business_id", business_id)
      .order("created_at", { ascending: false })
      .limit(200);

    if (kbError) throw kbError;

    // Score every chunk by keyword overlap with the message (not just the 10 newest).
    const STOP = new Set([
      "the", "and", "for", "you", "your", "can", "does", "with", "what", "how", "are", "that", "this", "not",
      "have", "has", "will", "from", "about", "pulse", "platform", "please", "tell", "me", "is", "it", "do",
      "një", "dhe", "për", "me", "nga", "çfarë", "si", "ka", "jeni", "mund", "është", "te", "në",
    ]);
    const words = Array.from(new Set(
      message.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !STOP.has(w)),
    ));
    const messageLower = message.toLowerCase();

    const scored = (kbChunks ?? []).map((chunk) => {
      const haystack = `${chunk.page_title ?? ""} ${chunk.summary ?? ""} ${chunk.content}`.toLowerCase();
      const tags = (chunk.topic_tags ?? []).map((t: string) => t.toLowerCase());
      let score = 0;
      for (const w of words) {
        if (haystack.includes(w)) score += 1;
        if (tags.some((t: string) => t.includes(w) || w.includes(t))) score += 3;
        if ((chunk.page_title ?? "").toLowerCase().includes(w)) score += 2;
      }
      if (tags.some((t: string) => t.length > 2 && messageLower.includes(t))) score += 2;
      return { chunk, score };
    }).sort((a, b) => b.score - a.score);

    const top = scored.filter((s) => s.score > 0).slice(0, 5).map((s) => s.chunk);
    const selected = top.length > 0 ? top : (kbChunks ?? []).slice(0, 3);

    const knowledgeContext = selected
      .map((chunk) => `- [${chunk.content_type}] ${chunk.page_title ? `${chunk.page_title}: ` : ""}${chunk.content.slice(0, 1200)}`)
      .join("\n");

    let templateInstruction = "";
    if (template) templateInstruction = `\nUse this template as a base, filling in placeholders:\n${template}`;

    const systemPrompt = `${roleCharter("business_ai")}\n\nYou are a business communication AI assistant.
Generate a reply to a potential lead message using ONLY the selected business context.

Business ID: ${businessProfile.id}
Business: ${businessProfile.business_name}
Industry: ${businessProfile.industry || "General"}
Services: ${businessProfile.main_services || "Various services"}
Language: ${businessProfile.language || "en"}
Tone: ${businessProfile.ai_tone || tone || "professional"}
Description: ${businessProfile.short_description || ""}
Audience: ${businessProfile.target_audience || ""}
Channel: ${channelType || "messaging"}
Sender: ${senderName || "potential customer"}
Matched keywords: ${keywords?.join(", ") || "none"}
Knowledge base:\n${knowledgeContext || "- No business knowledge available."}
${templateInstruction}

Write a natural, helpful reply that:
- addresses the sender's needs based on their message
- uses only the selected business information above
- includes a clear call-to-action
- matches the requested tone
- is concise (2-4 sentences max)
- never mixes in details from another business
- never invents prices, dates, or promises not provided`;

    const response = await routerChatCompletion({
        model: "google/gemini-3-flash-preview",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Generate a reply to this message: "${message}"` },
        ],
        tools: [{
          type: "function",
          function: {
            name: "generate_reply",
            description: "Return the generated reply",
            parameters: {
              type: "object",
              properties: { reply: { type: "string", description: "The generated reply text" } },
              required: ["reply"],
              additionalProperties: false,
            },
          },
        }],
        tool_choice: { type: "function", function: { name: "generate_reply" } },
      }, { workspaceId: businessProfile.workspace_id, userId: user_id, taskType: "sales_reply" });

    if (!response.ok) {
      if (response.status === 429) {
        return new Response(JSON.stringify({ error: "Rate limited, please try again later." }), {
          status: 429, headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
      if (response.status === 402) {
        return new Response(JSON.stringify({ error: "Credits required." }), {
          status: 402, headers: { ...getCors(req), "Content-Type": "application/json" },
        });
      }
      const t = await response.text();
      console.error("AI error:", response.status, t);
      throw new Error("AI reply generation failed");
    }

    const data = await response.json();
    const toolCall = data.choices?.[0]?.message?.tool_calls?.[0];
    const result = toolCall
      ? JSON.parse(toolCall.function.arguments)
      : { reply: "Thank you for your interest. We'd love to help. Please reach out to us directly for more details." };

    if (hoursSinceReset >= 24) {
      await supabase.from("subscriptions").update({
        ai_replies_today: 1, ai_replies_reset_at: now.toISOString(),
      }).eq("user_id", user_id);
    } else {
      await supabase.from("subscriptions").update({
        ai_replies_today: currentUsed + 1,
      }).eq("user_id", user_id);
    }

    return new Response(JSON.stringify(result), {
      headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("generate-reply error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), {
      status: 500, headers: { ...getCors(req), "Content-Type": "application/json" },
    });
  }
});
