import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import * as handoff from "../../../supabase/functions/_shared/telephony/voice-handoff";

const callSid = "CA" + "1".repeat(32);
const mainLine = "+12025550101";
const operator = "+12025550102";
const externalCaller = "+12025550103";
const base = "https://example.test/functions/v1/twilio-inbound-call";

type MockOptions = { signature?: boolean; voiceEnabled?: boolean; matchingCall?: boolean; phone?: string; agent?: string };
function inboundHandler(
  { signature = true, voiceEnabled = true, matchingCall = true, phone = operator, agent }: MockOptions = {},
) {
  let handler!: (request: Request) => Promise<Response>;
  const queries: Array<{ table: string; filters: Record<string, unknown> }> = [];
  const insert = vi.fn();
  const createClient = () => ({
    from(table: string) {
      const filters: Record<string, unknown> = {};
      queries.push({ table, filters });
      const query = {
        select: vi.fn(() => query),
        insert: vi.fn((value) => { insert(table, value); return query; }),
        eq: (key: string, value: unknown) => { filters[key] = value; return query; },
        order: () => query,
        limit: () => query,
        single: async () => ({ data: table === "workspaces" ? { owner_id: "test-user" } : { id: "test-row" } }),
        maybeSingle: async () => ({ data: table === "channels"
          ? { voice_ai_enabled: voiceEnabled, human_handoff_number: phone }
          : matchingCall ? { id: "mock-call" } : null }),
        then: (resolve: (result: unknown) => void) => resolve({ data: agent ? [{ user_id: agent }] : [] }),
      };
      return query;
    },
  });

  const source = readFileSync("supabase/functions/twilio-inbound-call/index.ts", "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(js, {
    exports: {}, Response, URL, URLSearchParams, console, Deno: { env: { get: () => "https://example.test" } },
    require(spec: string) {
      if (spec.includes("server.ts")) return { serve: (cb: typeof handler) => { handler = cb; } };
      if (spec.includes("supabase-js")) return { createClient };
      if (spec.includes("security-headers")) return { buildCorsHeaders: () => ({}) };
      if (spec.includes("webhook-signatures")) return { verifyTwilioSignature: async () => ({ ok: signature }) };
      if (spec.includes("twilio-workspace-resolver")) return {
        extractCalledNumber: () => mainLine,
        resolveWorkspaceFromCalledNumber: async () => ({
          workspace_id: "verified-workspace", channel_id: "verified-line",
          phone_number: mainLine, settings: { voice_language: "sq-AL" },
        }),
      };
      if (spec.includes("admin-client")) return { getServiceKey: () => "mock" };
      if (spec.includes("/providers.ts")) return { isTelephonyWebhookRequest: () => false };
      if (spec.includes("webhook-handler.ts")) return {};
      if (spec.includes("voice-handoff.ts")) return handoff;
      throw new Error(spec);
    },
  });
  return {
    request: (query = "", extra: Record<string, string> = {}) => handler(new Request(base + query, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ CallSid: callSid, To: mainLine, From: externalCaller, ...extra }).toString(),
    })),
    insert, queries,
  };
}

const exit = "?workspace_id=ignored&voice_relay=ended";
const requested = { SessionStatus: "ended", HandoffData: JSON.stringify({ reasonCode: handoff.HUMAN_HANDOFF_CODE, reason: "caller_requested" }) };

describe("Voice AI operator handoff", () => {
  it.each(["Më lidh me një operator", "Dua të flas me një njeri", "Dua me fol me një agjent", "Operator, ju lutem.", "Can I speak with a person?", "Connect me to a live agent."])("recognizes %s", (text) => {
    expect(handoff.wantsHumanOperator(text)).toBe(true);
  });

  it.each(["Do you ship to Germany?", "What does a real estate agent cost?", "Më duhet çmimi i shërbimit.", "Mos më lidh me një operator.", "I don't want to speak to a human."])("does not transfer %s", (text) => {
    expect(handoff.wantsHumanOperator(text)).toBe(false);
  });

  it("points the incoming relay to a POST action and gives a single Albanian virtual-assistant greeting", async () => {
    const { request } = inboundHandler();
    const xml = await (await request()).text();
    expect(xml).toContain('<Connect action="' + base + '?workspace_id=verified-workspace&amp;voice_relay=ended" method="POST">');
    expect(xml).toContain('language="sq-AL"');
    expect(xml).toContain('Jam asistenti virtual');
  });

  it("returns a dial to the configured number without another call record or recording", async () => {
    const { request, insert, queries } = inboundHandler();
    const xml = await (await request(exit, requested)).text();
    expect(xml).toContain('<Dial timeout="25" answerOnBridge="true">');
    expect(xml).toContain('<Number>' + operator + '</Number>');
    expect(xml).not.toMatch(/<Connect|<Record|record=/);
    expect(insert).not.toHaveBeenCalled();
    expect(queries).toContainEqual({ table: "call_records", filters: {
      workspace_id: "verified-workspace", channel_provider: "twilio", call_direction: "inbound", external_call_id: callSid,
    } });
  });

  it("rejects an invalid callback signature before accessing call records", async () => {
    const { request, queries } = inboundHandler({ signature: false });
    expect((await request(exit, requested)).status).toBe(403);
    expect(queries).toEqual([]);
  });

  it("does not dial for an ordinary end or an unknown call", async () => {
    const ordinary = await inboundHandler().request(exit, { SessionStatus: "ended", HandoffData: "{bad json" });
    const unknown = await inboundHandler({ matchingCall: false }).request(exit, requested);
    for (const response of [ordinary, unknown]) expect(await response.text()).not.toContain("<Dial");
  });

  it("falls back to an available workspace operator if the relay fails and the configured number loops", async () => {
    const { request } = inboundHandler({ phone: mainLine, agent: "test-agent" });
    const response = await request(exit, { SessionStatus: "failed" });
    expect(await response.text()).toContain("<Client>test-agent</Client>");
  });

  it("does not dial the caller back or use a destination supplied in the callback", async () => {
    const { request } = inboundHandler({ phone: externalCaller });
    const response = await request(exit, { ...requested, ForwardTo: operator });
    const xml = await response.text();
    expect(xml).not.toContain("<Dial");
    expect(xml).toContain("No operator is available.");
  });

  it("rejects invalid destinations and accepts a valid configured fallback", () => {
    expect(handoff.operatorPhone(["sip:someone@example.org", "+1 (202) 555-0102"], [mainLine])).toBe(operator);
    expect(handoff.operatorPhone([operator + "<"], [])).toBeNull();
  });
});
