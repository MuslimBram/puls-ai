import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { callAIRouter } from "../_shared/ai-router-helper.ts";
import { getServiceKey } from "../_shared/admin-client.ts";

const ALLOW_ANY_ORIGIN = false;
const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: ALLOW_ANY_ORIGIN });

const jsonResponse = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...getCors(req), "Content-Type": "application/json" },
  });

async function resolveAuthorizedWorkspaceId(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  requestedWorkspaceId?: string,
): Promise<string> {
  const adminResult = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (adminResult.error) throw adminResult.error;
  const isAdmin = Boolean(adminResult.data);

  if (requestedWorkspaceId) {
    const [memberResult, ownerResult] = await Promise.all([
      supabase.rpc("is_workspace_member", { _user_id: userId, _workspace_id: requestedWorkspaceId }),
      supabase.rpc("is_workspace_owner", { _user_id: userId, _workspace_id: requestedWorkspaceId }),
    ]);

    if (memberResult.error) throw memberResult.error;
    if (ownerResult.error) throw ownerResult.error;

    if (!memberResult.data && !ownerResult.data && !isAdmin) {
      throw new Error("FORBIDDEN_WORKSPACE");
    }

    return requestedWorkspaceId;
  }

  const [ownedResult, memberResult] = await Promise.all([
    supabase.from("workspaces").select("id").eq("owner_id", userId),
    supabase.from("workspace_members").select("workspace_id").eq("user_id", userId),
  ]);

  if (ownedResult.error) throw ownedResult.error;
  if (memberResult.error) throw memberResult.error;

  const candidates = new Set<string>();
  for (const row of ownedResult.data || []) candidates.add(row.id);
  for (const row of memberResult.data || []) if (row.workspace_id) candidates.add(row.workspace_id);

  if (candidates.size === 0) throw new Error("NO_WORKSPACE");
  if (candidates.size > 1) throw new Error("WORKSPACE_REQUIRED");

  return [...candidates][0];
}

const MAX_DRAFTS_PER_RUN = 20;

async function isEmailSuppressed(
  supabase: ReturnType<typeof createClient>,
  workspaceId: string,
  email: string,
): Promise<boolean> {
  // Consent rows are keyed by lead; find this person's leads through the Inbox.
  const { data: msgs } = await supabase
    .from("inbox_messages")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("sender_identifier", email)
    .limit(20);
  const ids = (msgs ?? []).map((m: { id: string }) => m.id);
  if (ids.length === 0) return false;
  const { data: leads } = await supabase.from("leads").select("id").in("inbox_message_id", ids).limit(20);
  const leadIds = (leads ?? []).map((l: { id: string }) => l.id);
  if (leadIds.length === 0) return false;
  const { data: rows } = await supabase
    .from("contact_consent")
    .select("consented, is_suppressed, opt_out_date")
    .eq("workspace_id", workspaceId)
    .eq("channel", "email")
    .in("lead_id", leadIds);
  return (rows ?? []).some((r: { consented: boolean; is_suppressed: boolean | null; opt_out_date: string | null }) =>
    r.consented === false || r.is_suppressed === true || !!r.opt_out_date
  );
}

async function draftFollowUp(args: {
  workspaceId: string;
  authHeader: string;
  name: string | null;
  rule: "within_24h" | "consented_email";
  channel: string;
  messages: string[];
  catalogText: string;
  stage: string;
}): Promise<string | null> {
  const system = [
    "You write one short follow-up message from a business to a person who contacted it.",
    "Write in the same language the person wrote in.",
    "Goal: help them take the next step to become a customer, by answering what they were interested in.",
    "Use only the catalog below. Never invent prices, discounts, stock, deadlines or testimonials.",
    "No pressure tactics and no false urgency. 2-4 sentences, one clear next step.",
    args.rule === "consented_email"
      ? "This is an email to someone who agreed to be contacted. End with one line saying they can reply STOP to stop these emails."
      : `This is a reply on ${args.channel} within 24 hours of their last message.`,
    "Return the message text only.",
  ].join("\n");
  const user = [
    `Name: ${args.name || "unknown"}`,
    `Stage: ${args.stage}`,
    `Their recent messages:\n${args.messages.join("\n") || "(none)"}`,
    `Catalog:\n${args.catalogText || "(empty)"}`,
  ].join("\n\n");
  try {
    const out = await callAIRouter([{ role: "user", content: user }], system, {
      taskType: "sales_reply",
      workspaceId: args.workspaceId,
      authHeader: args.authHeader,
      maxTokens: 400,
    });
    const text = String(out ?? "").trim();
    return text ? text.slice(0, 1500) : null;
  } catch (e) {
    console.error("score-visitors draft failed:", e instanceof Error ? e.message : "unknown");
    return null;
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = getServiceKey()!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const authHeader = req.headers.get("authorization") || req.headers.get("Authorization");
    if (!authHeader) {
      return jsonResponse(req, { error: "Unauthorized" }, 401);
    }

    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !user) {
      return jsonResponse(req, { error: "Unauthorized" }, 401);
    }

    const body = await req.json().catch(() => ({}));
    const requestedWorkspaceId = typeof body?.workspace_id === "string" ? body.workspace_id : undefined;

    let workspaceId: string;
    try {
      workspaceId = await resolveAuthorizedWorkspaceId(supabase, user.id, requestedWorkspaceId);
    } catch (err) {
      const code = err instanceof Error ? err.message : "WORKSPACE_REQUIRED";
      if (code === "FORBIDDEN_WORKSPACE") return jsonResponse(req, { error: "Forbidden" }, 403);
      if (code === "NO_WORKSPACE") return jsonResponse(req, { error: "No workspace available" }, 403);
      if (code === "WORKSPACE_REQUIRED") {
        return jsonResponse(req, { error: "workspace_id required when multiple workspaces are available" }, 400);
      }
      throw err;
    }

    const { data: conversations } = await supabase
      .from("ai_conversations")
      .select("visitor_email, visitor_name, visitor_message, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(500);

    const { data: inboxMessages } = await supabase
      .from("inbox_messages")
      .select("sender_identifier, sender_name, message_content, created_at, channel_type, direction, metadata")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(500);

    const visitorMap = new Map<string, {
      name: string | null;
      email: string | null;
      visits: number;
      conversations: number;
      lastVisit: string;
      firstSeen: string;
      messages: string[];
      lastInboundAt: string | null;
      lastInboundChannel: string | null;
    }>();

    // The business's own catalog, used to write relevant follow-ups.
    const { data: catalogRows } = await supabase
      .from("business_knowledge_items")
      .select("item_type, title, summary")
      .eq("workspace_id", workspaceId)
      .eq("is_current", true)
      .in("item_type", ["product", "service"])
      .order("confidence", { ascending: false })
      .limit(12);
    const catalogText = (catalogRows ?? [])
      .map((r) => `- [${r.item_type}] ${r.title ?? ""}${r.summary ? ` — ${String(r.summary).slice(0, 140)}` : ""}`)
      .join("\n");
    let draftsLeft = MAX_DRAFTS_PER_RUN;
    let drafted = 0;

    for (const conv of conversations ?? []) {
      const id = conv.visitor_email || conv.visitor_name || "anonymous";
      const existing = visitorMap.get(id) || {
        name: null,
        email: null,
        visits: 0,
        conversations: 0,
        lastVisit: conv.created_at,
        firstSeen: conv.created_at,
        messages: [],
        lastInboundAt: null,
        lastInboundChannel: null,
      };
      existing.name = existing.name || conv.visitor_name;
      existing.email = existing.email || conv.visitor_email;
      existing.conversations++;
      existing.messages.push((conv.visitor_message || "").slice(0, 200));
      if (conv.created_at > existing.lastVisit) existing.lastVisit = conv.created_at;
      if (conv.created_at < existing.firstSeen) existing.firstSeen = conv.created_at;
      visitorMap.set(id, existing);
    }

    for (const msg of inboxMessages ?? []) {
      // Our own replies are not visitor behaviour.
      if (msg.direction === "outbound") continue;
      const meta = (msg.metadata ?? {}) as Record<string, unknown>;
      const visitorKey = typeof meta.visitor_key === "string" ? meta.visitor_key : "";
      const id = visitorKey || msg.sender_identifier || msg.sender_name || "anonymous";
      const existing = visitorMap.get(id) || {
        name: null,
        email: null,
        visits: 0,
        conversations: 0,
        lastVisit: msg.created_at,
        firstSeen: msg.created_at,
        messages: [],
        lastInboundAt: null,
        lastInboundChannel: null,
      };
      if (!existing.lastInboundAt || msg.created_at > existing.lastInboundAt) {
        existing.lastInboundAt = msg.created_at;
        existing.lastInboundChannel = msg.channel_type ?? null;
      }
      const metaEmail = typeof meta.visitor_email === "string" ? meta.visitor_email : "";
      existing.email = existing.email || metaEmail || (String(msg.sender_identifier ?? "").includes("@") ? msg.sender_identifier : null);
      existing.name = existing.name || msg.sender_name;
      existing.visits++;
      existing.conversations++;
      existing.messages.push((msg.message_content || "").slice(0, 200));
      if (msg.created_at > existing.lastVisit) existing.lastVisit = msg.created_at;
      if (msg.created_at < existing.firstSeen) existing.firstSeen = msg.created_at;
      visitorMap.set(id, existing);
    }

    let scored = 0;

    for (const [identifier, data] of visitorMap) {
      if (identifier === "anonymous") continue;

      const conversationScore = Math.min(data.conversations / 10, 0.4);
      const visitScore = Math.min(data.visits / 20, 0.2);
      const recency = (Date.now() - new Date(data.lastVisit).getTime()) / (1000 * 60 * 60 * 24);
      const recencyScore = recency < 1 ? 0.3 : recency < 7 ? 0.2 : recency < 30 ? 0.1 : 0;
      const engagementScore = data.messages.length > 5 ? 0.1 : 0;
      const intentScore = Math.min(conversationScore + visitScore + recencyScore + engagementScore, 1);

      let classification = "curious_visitor";
      if (intentScore >= 0.8) classification = "high_value_prospect";
      else if (intentScore >= 0.6) classification = "potential_buyer";
      else if (intentScore >= 0.35) classification = "interested_lead";

      let aiClassification = classification;
      if (data.messages.length > 0) {
        const aiRaw = await callAIRouter(
          [
            {
              role: "user",
              content: `Visitor: ${data.name || identifier}\nConversations: ${data.conversations}\nVisits: ${data.visits}\nLast visit: ${data.lastVisit}\nFirst seen: ${data.firstSeen}\nRecent messages:\n${data.messages.slice(0, 5).join("\n")}`,
            },
          ],
          "You classify website visitors based on their behavior. Return JSON only: {\"classification\":\"curious_visitor|interested_lead|potential_buyer|high_value_prospect|promoter\",\"reasoning\":\"string\",\"suggested_action\":\"string\"}",
          {
            taskType: "text_classification",
            workspaceId,
            authHeader,
            maxTokens: 500,
          },
        );

        try {
          const parsed = JSON.parse(aiRaw.replace(/```json\n?/g, "").replace(/```/g, "").trim()) as Record<string, unknown>;
          aiClassification = String(parsed.classification || classification);
        } catch {
          throw new Error("INVALID_AI_RESPONSE_FORMAT");
        }
      }

      // A profile belongs to the workspace, not to whichever member ran the scoring.
      const { data: existing } = await supabase
        .from("visitor_profiles")
        .select("id, metadata, visitor_email, total_visits, total_pages_viewed")
        .eq("workspace_id", workspaceId)
        .eq("visitor_identifier", identifier)
        .limit(1)
        .maybeSingle();
      let profileId: string | null = existing?.id ?? null;

      if (existing) {
        await supabase
          .from("visitor_profiles")
          .update({
            workspace_id: workspaceId,
            classification: aiClassification,
            intent_score: intentScore,
            // The tracker counts real visits; keep the larger of the two counts.
            total_visits: Math.max(existing.total_visits ?? 0, data.visits),
            total_conversations: data.conversations,
            last_visit_at: data.lastVisit,
            visitor_name: data.name,
            visitor_email: data.email || existing.visitor_email,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existing.id);
      } else {
        const { data: inserted } = await supabase.from("visitor_profiles").insert({
          user_id: user.id,
          workspace_id: workspaceId,
          visitor_identifier: identifier,
          visitor_name: data.name,
          visitor_email: data.email,
          classification: aiClassification,
          intent_score: intentScore,
          total_visits: data.visits,
          total_conversations: data.conversations,
          last_visit_at: data.lastVisit,
          first_seen_at: data.firstSeen,
        }).select("id").single();
        profileId = (inserted?.id as string | undefined) ?? null;
      }

      // ── Follow-up drafts. Nothing is sent from here: a person approves each one.
      // Rule 1: within 24 hours of the customer's last message the business may
      //         reply on the same channel.
      // Rule 2: after that, only people who left an email AND ticked consent,
      //         and only by email.
      // Everyone else gets no message.
      if (profileId && draftsLeft > 0 && intentScore > 0.3) {
        const consent = ((existing?.metadata as Record<string, unknown> | null)?.contact_consent ?? null) as
          | { email?: boolean }
          | null;
        const email = data.email || existing?.visitor_email || null;
        const hoursSinceInbound = data.lastInboundAt
          ? (Date.now() - new Date(data.lastInboundAt).getTime()) / 3_600_000
          : Infinity;

        let rule: "within_24h" | "consented_email" | null = null;
        let channel = "";
        if (hoursSinceInbound <= 24 && data.lastInboundChannel) {
          rule = "within_24h";
          channel = data.lastInboundChannel;
        } else if (recency > 3 && consent?.email === true && email) {
          const suppressed = await isEmailSuppressed(supabase, workspaceId, email);
          if (!suppressed) {
            rule = "consented_email";
            channel = "email";
          }
        }

        if (rule) {
          const { data: openTasks } = await supabase
            .from("reengagement_tasks")
            .select("id")
            .eq("workspace_id", workspaceId)
            .eq("visitor_id", profileId)
            .eq("status", "pending")
            .limit(1);

          if ((openTasks ?? []).length === 0) {
            const draft = await draftFollowUp({
              workspaceId,
              authHeader,
              name: data.name,
              rule,
              channel,
              messages: data.messages.slice(0, 5),
              catalogText,
              stage: aiClassification,
            });
            if (draft) {
              await supabase.from("reengagement_tasks").insert({
                user_id: user.id,
                workspace_id: workspaceId,
                visitor_id: profileId,
                task_type: rule === "within_24h" ? "reply_within_24h" : "consented_follow_up",
                channel,
                status: "pending",
                suggested_message: draft,
                scheduled_at: rule === "within_24h" && data.lastInboundAt
                  ? new Date(new Date(data.lastInboundAt).getTime() + 23 * 3_600_000).toISOString()
                  : null,
                metadata: {
                  rule,
                  requires_approval: true,
                  ai_generated: true,
                  last_inbound_at: data.lastInboundAt,
                  window_closes_at: rule === "within_24h" && data.lastInboundAt
                    ? new Date(new Date(data.lastInboundAt).getTime() + 24 * 3_600_000).toISOString()
                    : null,
                },
              } as never);
              draftsLeft--;
              drafted++;
            }
          }
        }
      }

      scored++;
    }

    return jsonResponse(req, { scored, drafted, total: visitorMap.size, workspace_id: workspaceId });
  } catch (e) {
    console.error("score-visitors error:", e);
    if (e instanceof Error && e.message.startsWith("ai-router ")) {
      const statusMatch = e.message.match(/^ai-router\s+(\d+)/);
      const status = statusMatch ? Number(statusMatch[1]) : 502;
      return jsonResponse(req, { error: e.message }, status);
    }
    if (e instanceof Error && e.message === "INVALID_AI_RESPONSE_FORMAT") {
      return jsonResponse(req, { error: "Invalid AI response format" }, 502);
    }
    return jsonResponse(req, { error: e instanceof Error ? e.message : "Unknown error" }, 500);
  }
});
