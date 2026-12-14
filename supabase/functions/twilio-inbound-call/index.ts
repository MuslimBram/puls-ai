import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { verifyTwilioSignature } from "../_shared/webhook-signatures.ts";
import { extractCalledNumber, resolveWorkspaceFromCalledNumber } from "../_shared/twilio-workspace-resolver.ts";
import { getServiceKey } from "../_shared/admin-client.ts";
import { handleTelephonyWebhook } from "../_shared/telephony/webhook-handler.ts";
import { isTelephonyWebhookRequest } from "../_shared/telephony/providers.ts";

import { operatorPhone, shouldRouteRelayExit } from "../_shared/telephony/voice-handoff.ts";

const ALLOW_ANY_ORIGIN = true;
const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: ALLOW_ANY_ORIGIN });

interface IvrNode {
  id: string;
  type: "greeting" | "menu" | "transfer" | "voicemail" | "time_check" | "play_message" | "hangup";
  label: string;
  config: Record<string, unknown>;
}

interface IvrEdge {
  source: string;
  target: string;
  label?: string;
  condition?: string;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: getCors(req) });
  }

  // Telnyx / Plivo / Vonage / Custom SIP webhooks (authenticated by the
  // per-channel URL token + provider signature inside the handler).
  if (isTelephonyWebhookRequest(new URL(req.url))) {
    return handleTelephonyWebhook(req);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = getServiceKey()!;
  const supabase = createClient(supabaseUrl, serviceKey);

  try {
    const contentType = req.headers.get("content-type") || "";
    const rawBody = await req.text();
    const url = new URL(req.url);
    const ivrNodeId = url.searchParams.get("ivr_node");

    // SECURITY: Resolve the workspace from the called number before signature
    // validation. Query-string workspace_id is routing metadata only and is
    // never an authorization fallback.
    const calledNumberForResolution = extractCalledNumber(rawBody, contentType);
    const wsCreds = await resolveWorkspaceFromCalledNumber(
      calledNumberForResolution,
      ["voip", "voice"],
      supabase,
    );

    if (!wsCreds) {
      console.warn(`[twilio-inbound-call] Workspace resolution failed (called=${calledNumberForResolution})`);
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`,
        { status: 403, headers: { ...getCors(req), "Content-Type": "application/xml" } },
      );
    }

    const sigCheck = await verifyTwilioSignature(
      req,
      rawBody,
      contentType,
      wsCreds.decrypted_auth_token,
    );
    if (!sigCheck.ok) {
      console.warn(`[twilio-inbound-call] Signature rejected: ${sigCheck.reason} (called=${calledNumberForResolution})`);
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`,
        { status: 403, headers: { ...getCors(req), "Content-Type": "application/xml" } },
      );
    }

    const resolvedWorkspaceId = wsCreds.workspace_id;
    const params: Record<string, string> = {};
    if (contentType.includes("application/x-www-form-urlencoded")) {
      new URLSearchParams(rawBody).forEach((value, key) => { params[key] = value; });
    }

    const callSid = params.CallSid;
    const callerNumber = params.From || params.Caller || "unknown";
    const calledNumber = params.To || params.Called || "unknown";
    const callerName = params.CallerName || null;
    const digits = params.Digits || null;

    const { data: workspace } = await supabase
      .from("workspaces")
      .select("owner_id")
      .eq("id", resolvedWorkspaceId)
      .single();

    if (!workspace) {
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, this service is unavailable.</Say><Hangup/></Response>`,
        { headers: { ...getCors(req), "Content-Type": "application/xml" } },
      );
    }

    const statusCallbackUrl = `${supabaseUrl}/functions/v1/twilio-status-callback?workspace_id=${resolvedWorkspaceId}`;
    const inboundUrl = `${supabaseUrl}/functions/v1/twilio-inbound-call?workspace_id=${resolvedWorkspaceId}`;

    if (url.searchParams.get("voice_relay") === "ended") {
      const xmlHeaders = { ...getCors(req), "Content-Type": "application/xml" };
      const reply = (body: string) => new Response(
        `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`,
        { headers: xmlHeaders },
      );
      if (!callSid || !shouldRouteRelayExit({
        sessionStatus: params.SessionStatus,
        handoffData: params.HandoffData,
      })) return reply("<Hangup/>");

      // Run after the original Twilio verification. Do not re-enter Voice AI or
      // create another call record for the same inbound leg.
      const { data: call } = await supabase.from("call_records").select("id")
        .eq("workspace_id", resolvedWorkspaceId)
        .eq("channel_provider", "twilio")
        .eq("call_direction", "inbound")
        .eq("external_call_id", callSid)
        .limit(1).maybeSingle();
      if (!call) return reply("<Hangup/>");

      const { data: line } = await supabase.from("channels").select("human_handoff_number")
        .eq("id", wsCreds.channel_id).eq("workspace_id", resolvedWorkspaceId).maybeSingle();
      const target = operatorPhone(
        [line?.human_handoff_number, wsCreds.settings.agent_forward_number],
        [wsCreds.phone_number, wsCreds.settings.forwarded_from_number, callerNumber],
      );
      if (target) return reply(`<Dial timeout="25" answerOnBridge="true"><Number>${target}</Number></Dial>`);

      const { data: agents } = await supabase.from("agent_telephony_state").select("user_id")
        .eq("workspace_id", resolvedWorkspaceId).eq("telephony_status", "online")
        .order("calls_handled_today", { ascending: true }).limit(1);
      const agent = agents?.[0];
      if (agent) {
        return reply(`<Dial timeout="25" answerOnBridge="true"><Client>${esc(agent.user_id)}</Client></Dial>`);
      }
      return reply("<Say>No operator is available. Please try again later.</Say><Hangup/>");
    }

    if (ivrNodeId) {
      const twiml = await handleIvrNode(
        supabase,
        resolvedWorkspaceId,
        ivrNodeId,
        digits,
        inboundUrl,
        statusCallbackUrl,
      );
      return new Response(twiml, { headers: { ...getCors(req), "Content-Type": "application/xml" } });
    }

    if (!digits) {
      const { data: callRecord } = await supabase
        .from("call_records")
        .insert({
          user_id: workspace.owner_id,
          workspace_id: resolvedWorkspaceId,
          contact_phone: callerNumber,
          contact_name: callerName,
          call_direction: "inbound",
          call_status: "ringing",
          channel_provider: "twilio",
          external_call_id: callSid,
        })
        .select()
        .single();

      await supabase.from("active_calls").insert({
        workspace_id: resolvedWorkspaceId,
        caller_number: callerNumber,
        callee_number: calledNumber,
        caller_name: callerName,
        direction: "inbound",
        status: "ringing",
        sip_call_id: callSid,
        call_record_id: callRecord?.id || null,
      });
    }

    // AI voice receptionist: when enabled on the channel, new calls go to
    // voice-ai-relay (ConversationRelay) in the channel's language. Before
    // this, nothing ever routed calls to the relay.
    if (!digits && callSid) {
      const { data: aiChannel } = await supabase
        .from("channels")
        .select("voice_ai_enabled")
        .eq("id", wsCreds.channel_id)
        .maybeSingle();
      if (aiChannel?.voice_ai_enabled) {
        const language = wsCreds.settings.voice_language || "en-US";
        const relayUrl = `${supabaseUrl.replace(/^http/, "ws")}/functions/v1/voice-ai-relay`
          + `?CallSid=${encodeURIComponent(callSid)}&To=${encodeURIComponent(calledNumber)}&From=${encodeURIComponent(callerNumber)}`;
        const greeting = language.toLowerCase().startsWith("sq")
          ? "Përshëndetje! Jam asistenti virtual. Si mund t'ju ndihmoj?"
          : "Hello! I’m the virtual assistant. How can I help?";
        const voiceAttr = wsCreds.settings.tts_voice ? ` voice="${esc(wsCreds.settings.tts_voice)}"` : "";
        const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${esc(inboundUrl + "&voice_relay=ended")}" method="POST">
    <ConversationRelay url="${esc(relayUrl)}" language="${esc(language)}" transcriptionProvider="Google"${voiceAttr} interruptible="true" welcomeGreeting="${esc(greeting)}" />
  </Connect>
</Response>`;
        return new Response(twiml, { headers: { ...getCors(req), "Content-Type": "application/xml" } });
      }
    }

    const { data: ivrFlow } = await supabase
      .from("ivr_flows")
      .select("*")
      .eq("workspace_id", resolvedWorkspaceId)
      .eq("is_active", true)
      .single();

    if (ivrFlow?.nodes && (ivrFlow.nodes as IvrNode[]).length > 0) {
      const nodes = ivrFlow.nodes as IvrNode[];
      const edges = ivrFlow.edges as IvrEdge[];
      const targetIds = new Set(edges.map(e => e.target));
      const rootNode = nodes.find(n => !targetIds.has(n.id)) || nodes[0];

      const twiml = buildIvrNodeTwiml(rootNode, nodes, edges, inboundUrl, statusCallbackUrl);
      return new Response(twiml, { headers: { ...getCors(req), "Content-Type": "application/xml" } });
    }

    const businessHoursResult = checkBusinessHours(ivrFlow?.settings as Record<string, unknown> | null);

    if (!businessHoursResult.isOpen) {
      const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">${esc(businessHoursResult.message)}</Say>
  <Record maxLength="120" transcribe="true" transcribeCallback="${statusCallbackUrl}&amp;event=transcription" />
  <Say voice="Polly.Amy">Thank you. Goodbye.</Say>
  <Hangup/>
</Response>`;
      return new Response(twiml, { headers: { ...getCors(req), "Content-Type": "application/xml" } });
    }

    const twiml = await routeToAgent(
      supabase,
      resolvedWorkspaceId,
      callSid,
      callerNumber,
      statusCallbackUrl,
    );
    return new Response(twiml, { headers: { ...getCors(req), "Content-Type": "application/xml" } });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Unknown error";
    console.error("twilio-inbound-call error:", msg);
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Say>An error occurred. Please try again.</Say><Hangup/></Response>`,
      { headers: { ...getCors(req), "Content-Type": "application/xml" }, status: 200 },
    );
  }
});

async function handleIvrNode(
  supabase: ReturnType<typeof createClient>,
  workspaceId: string,
  nodeId: string,
  digits: string | null,
  inboundUrl: string,
  statusCallbackUrl: string,
): Promise<string> {
  const { data: ivrFlow } = await supabase
    .from("ivr_flows")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("is_active", true)
    .single();

  if (!ivrFlow) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>IVR configuration not found.</Say><Hangup/></Response>`;
  }

  const nodes = ivrFlow.nodes as IvrNode[];
  const edges = ivrFlow.edges as IvrEdge[];
  const currentNode = nodes.find(n => n.id === nodeId);

  if (!currentNode) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>Menu option not found.</Say><Hangup/></Response>`;
  }

  if (digits && currentNode.type === "menu") {
    const matchingEdge = edges.find(e =>
      e.source === nodeId && (e.condition === digits || e.label === digits)
    );

    if (matchingEdge) {
      const nextNode = nodes.find(n => n.id === matchingEdge.target);
      if (nextNode) {
        return buildIvrNodeTwiml(nextNode, nodes, edges, inboundUrl, statusCallbackUrl);
      }
    }

    return buildIvrNodeTwiml(currentNode, nodes, edges, inboundUrl, statusCallbackUrl, true);
  }

  // A <Redirect> to ivr_node=X means "play node X". The previous code jumped to
  // the node AFTER X, so callers skipped the redirected greeting/menu.
  return buildIvrNodeTwiml(currentNode, nodes, edges, inboundUrl, statusCallbackUrl);
}

function buildIvrNodeTwiml(
  node: IvrNode,
  allNodes: IvrNode[],
  edges: IvrEdge[],
  inboundUrl: string,
  statusCallbackUrl: string,
  isRetry = false,
): string {
  const config = node.config || {};

  switch (node.type) {
    case "greeting":
    case "play_message": {
      const message = (config.message as string) || "Welcome.";
      const nextEdge = edges.find(e => e.source === node.id);
      if (nextEdge) {
        const nextNode = allNodes.find(n => n.id === nextEdge.target);
        if (nextNode) {
          return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">${esc(message)}</Say>
  <Redirect method="POST">${inboundUrl}&amp;ivr_node=${esc(nextEdge.target)}</Redirect>
</Response>`;
        }
      }
      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">${esc(message)}</Say>
  <Hangup/>
</Response>`;
    }

    case "menu": {
      const prompt = (config.prompt as string) || "Please select an option.";
      const retryMsg = isRetry ? "Invalid selection. " : "";
      const numDigits = (config.num_digits as number) || 1;
      const timeout = (config.timeout as number) || 5;

      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather numDigits="${numDigits}" timeout="${timeout}" action="${inboundUrl}&amp;ivr_node=${esc(node.id)}" method="POST">
    <Say voice="Polly.Amy">${esc(retryMsg + prompt)}</Say>
  </Gather>
  <Say voice="Polly.Amy">We didn't receive any input. Goodbye.</Say>
  <Hangup/>
</Response>`;
    }

    case "transfer": {
      const transferNumber = (config.number as string) || "";
      const transferQueue = (config.queue_name as string) || "";

      if (transferQueue) {
        return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">Transferring you now. Please hold.</Say>
  <Enqueue waitUrl="${inboundUrl}&amp;ivr_node=hold_music">${esc(transferQueue)}</Enqueue>
</Response>`;
      }

      if (transferNumber) {
        return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">Transferring your call now.</Say>
  <Dial record="record-from-answer-dual" recordingStatusCallback="${statusCallbackUrl}&amp;event=recording" recordingStatusCallbackMethod="POST">
    <Number>${esc(transferNumber)}</Number>
  </Dial>
</Response>`;
      }

      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">Please hold while we connect you to an agent.</Say>
  <Dial record="record-from-answer-dual" recordingStatusCallback="${statusCallbackUrl}&amp;event=recording" recordingStatusCallbackMethod="POST" timeout="30">
    <Client>agent</Client>
  </Dial>
  <Say voice="Polly.Amy">Sorry, no agents are available. Please try again later.</Say>
  <Hangup/>
</Response>`;
    }

    case "voicemail": {
      const vmMessage = (config.message as string) || "Please leave a message after the beep.";
      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">${esc(vmMessage)}</Say>
  <Record maxLength="120" transcribe="true" transcribeCallback="${statusCallbackUrl}&amp;event=transcription" />
  <Say voice="Polly.Amy">Thank you. Goodbye.</Say>
  <Hangup/>
</Response>`;
    }

    case "time_check": {
      const result = checkBusinessHours(config as Record<string, unknown>);
      const openEdge = edges.find(e => e.source === node.id && (e.label === "open" || e.condition === "open"));
      const closedEdge = edges.find(e => e.source === node.id && (e.label === "closed" || e.condition === "closed"));

      const targetEdge = result.isOpen ? openEdge : closedEdge;
      if (targetEdge) {
        return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Redirect method="POST">${inboundUrl}&amp;ivr_node=${esc(targetEdge.target)}</Redirect>
</Response>`;
      }

      if (!result.isOpen) {
        return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">${esc(result.message)}</Say>
  <Hangup/>
</Response>`;
      }

      const nextEdge = edges.find(e => e.source === node.id);
      if (nextEdge) {
        return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Redirect method="POST">${inboundUrl}&amp;ivr_node=${esc(nextEdge.target)}</Redirect>
</Response>`;
      }
      return `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`;
    }

    case "hangup":
    default: {
      const byeMsg = (config.message as string) || "Thank you for calling. Goodbye.";
      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">${esc(byeMsg)}</Say>
  <Hangup/>
</Response>`;
    }
  }
}

function checkBusinessHours(settings: Record<string, unknown> | null): { isOpen: boolean; message: string } {
  if (!settings?.business_hours) {
    return { isOpen: true, message: "" };
  }

  const hours = settings.business_hours as Record<string, { open: string; close: string }>;
  const now = new Date();
  const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const dayName = dayNames[now.getUTCDay()];
  const todayHours = hours[dayName];

  if (!todayHours || !todayHours.open || !todayHours.close) {
    return {
      isOpen: false,
      message: (settings.closed_message as string) || "We are currently closed. Please call back during business hours or leave a message.",
    };
  }

  const [openH, openM] = todayHours.open.split(":").map(Number);
  const [closeH, closeM] = todayHours.close.split(":").map(Number);
  const currentMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const openMinutes = openH * 60 + openM;
  const closeMinutes = closeH * 60 + closeM;

  if (currentMinutes >= openMinutes && currentMinutes < closeMinutes) {
    return { isOpen: true, message: "" };
  }

  return {
    isOpen: false,
    message: (settings.closed_message as string) || "We are currently closed. Please call back during business hours or leave a message.",
  };
}

async function routeToAgent(
  supabase: ReturnType<typeof createClient>,
  workspaceId: string,
  callSid: string,
  callerNumber: string,
  statusCallbackUrl: string,
): Promise<string> {
  const { data: queues } = await supabase
    .from("call_queues")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("is_active", true)
    .order("priority", { ascending: false });

  const { data: agents } = await supabase
    .from("agent_telephony_state")
    .select("user_id, sip_extension, telephony_status, calls_handled_today")
    .eq("workspace_id", workspaceId)
    .eq("telephony_status", "online");

  if (!agents || agents.length === 0) {
    await supabase
      .from("active_calls")
      .update({ status: "queued", updated_at: new Date().toISOString() })
      .eq("sip_call_id", callSid)
      .eq("workspace_id", workspaceId);

    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">Thank you for calling. All agents are currently busy. Please hold.</Say>
  <Play loop="3">http://com.twilio.sounds.music.s3.amazonaws.com/oldDog_-_endless_goodbye_%28instr.%29.mp3</Play>
  <Say voice="Polly.Amy">Sorry, no agents are available. Please leave a message after the beep.</Say>
  <Record maxLength="120" transcribe="true" transcribeCallback="${statusCallbackUrl}&amp;event=transcription" />
  <Hangup/>
</Response>`;
  }

  const strategy = queues?.[0]?.strategy || "round_robin";
  let selectedAgent = agents[0];

  if (strategy === "least_busy") {
    selectedAgent = agents.reduce((min, a) =>
      (a.calls_handled_today || 0) < (min.calls_handled_today || 0) ? a : min,
    agents[0]);
  } else if (strategy === "ring_all") {
    const clientTags = agents.map(a => `    <Client>${a.user_id}</Client>`).join("\n");
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">Please hold while we connect you.</Say>
  <Dial record="record-from-answer-dual" recordingStatusCallback="${statusCallbackUrl}&amp;event=recording" recordingStatusCallbackMethod="POST" timeout="30">
${clientTags}
  </Dial>
  <Say voice="Polly.Amy">Sorry, no agents answered. Please leave a message.</Say>
  <Record maxLength="120" transcribe="true" transcribeCallback="${statusCallbackUrl}&amp;event=transcription" />
  <Hangup/>
</Response>`;
  }

  if (selectedAgent.sip_extension) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">Please hold while we connect you to an agent.</Say>
  <Dial record="record-from-answer-dual" recordingStatusCallback="${statusCallbackUrl}&amp;event=recording" recordingStatusCallbackMethod="POST" timeout="30">
    <Sip>${esc(selectedAgent.sip_extension)}</Sip>
  </Dial>
  <Say voice="Polly.Amy">The agent is not available. Please leave a message.</Say>
  <Record maxLength="120" transcribe="true" transcribeCallback="${statusCallbackUrl}&amp;event=transcription" />
  <Hangup/>
</Response>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Amy">Please hold while we connect you to an agent.</Say>
  <Dial record="record-from-answer-dual" recordingStatusCallback="${statusCallbackUrl}&amp;event=recording" recordingStatusCallbackMethod="POST" timeout="30">
    <Client>${selectedAgent.user_id}</Client>
  </Dial>
  <Say voice="Polly.Amy">Sorry, no agents answered. Please leave a message.</Say>
  <Record maxLength="120" transcribe="true" transcribeCallback="${statusCallbackUrl}&amp;event=transcription" />
  <Hangup/>
</Response>`;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
