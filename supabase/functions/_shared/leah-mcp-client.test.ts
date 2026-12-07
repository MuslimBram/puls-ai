// deno test --allow-net --allow-env supabase/functions/_shared/leah-mcp-client.test.ts
// Unit tests run offline. Set LEAH_MCP_LIVE_URL (e.g. https://mcp.deepwiki.com/mcp)
// to also run the live test against a real Streamable HTTP MCP server.
import { assert, assertEquals, assertRejects, assertThrows } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import {
  classifyReadOnly, decodeChunked, hostAllowed, McpError, McpSession, normalizeTool, parseAllowList,
  parseSseMessages, toolResultText, validateMcpUrl, type HttpExchange, type HttpRequest,
} from "./leah-mcp-client.ts";
import { exposedToolName } from "./leah-connector-tools.ts";
import { toolStep, withToolResult } from "./leah-tool-loop.ts";

Deno.test("URL rules: https, public hostnames, ports, allow-list", () => {
  const code = (u: string, allow: string[] | null = null) => {
    try { validateMcpUrl(u, allow); return "ok"; } catch (e) { return (e as McpError).code; }
  };
  assertEquals(code("https://mcp.example.com/mcp"), "ok");
  assertEquals(code("http://mcp.example.com/mcp"), "https_required");
  assertEquals(code("https://127.0.0.1/mcp"), "ip_literal_not_allowed");
  assertEquals(code("https://[::1]/mcp"), "ip_literal_not_allowed");
  assertEquals(code("https://localhost/mcp"), "host_not_public");
  assertEquals(code("https://printer.local/mcp"), "host_not_public");
  assertEquals(code("https://intranet/mcp"), "host_not_public");
  assertEquals(code("https://a:b@mcp.example.com/mcp"), "credentials_in_url");
  assertEquals(code("https://mcp.example.com:22/mcp"), "port_not_allowed");
  assertEquals(code("https://mcp.example.com:8443/mcp"), "ok");
  assertEquals(code("https://mcp.example.com/mcp", parseAllowList("*.example.com")), "ok");
  assertEquals(code("https://mcp.other.com/mcp", parseAllowList("*.example.com, api.foo.io")), "host_not_allowed");
  assert(hostAllowed("api.foo.io", ["api.foo.io"]));
  assert(!hostAllowed("example.com", ["*.example.com"]));
  assert(!hostAllowed("evil-example.com", ["*.example.com"]));
});

Deno.test("read-only only when the server says so and the name agrees", () => {
  assert(classifyReadOnly("search_docs", { readOnlyHint: true }));
  assert(!classifyReadOnly("search_docs", {}));
  assert(!classifyReadOnly("search_docs", { readOnlyHint: true, destructiveHint: true }));
  assert(!classifyReadOnly("deleteRecord", { readOnlyHint: true }));
  assert(!classifyReadOnly("send_email", { readOnlyHint: true }));
  assert(!classifyReadOnly("create-invoice", { readOnlyHint: true }));
  assert(classifyReadOnly("get_settings", { readOnlyHint: true }));
});

Deno.test("tool normalization caps and fixes schemas", () => {
  const t = normalizeTool({ name: "x", description: "d".repeat(5000), inputSchema: { type: "string" } })!;
  assertEquals(t.inputSchema, { type: "object", properties: {} });
  assertEquals(t.description.length, 1000);
  assertEquals(normalizeTool({ name: "" }), null);
  assertEquals(normalizeTool({ name: "big", inputSchema: { type: "object", properties: { a: { description: "x".repeat(20000) } } } }), null);
});

Deno.test("SSE and chunked parsing", () => {
  const sse = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nid: 1\ndata: {"jsonrpc":"2.0","id":1,\ndata: "result":{"ok":true}}\n\ndata: {"partial"';
  const msgs = parseSseMessages(sse);
  assertEquals(msgs.length, 2);
  assertEquals((msgs[1] as Record<string, unknown>).id, 1);
  const enc = new TextEncoder();
  const chunked = enc.encode("5\r\nhello\r\n6;ext=1\r\n world\r\n0\r\n\r\n");
  const d = decodeChunked(chunked)!;
  assert(d.complete);
  assertEquals(new TextDecoder().decode(d.data), "hello world");
  assertEquals(decodeChunked(enc.encode("zz\r\n")), null);
  assert(!decodeChunked(enc.encode("5\r\nhel"))!.complete);
});

Deno.test("tool results become bounded text", () => {
  assertEquals(toolResultText({ content: [{ type: "text", text: "a" }, { type: "image", data: "..." }] }).text, "a\n[image omitted]");
  assertEquals(toolResultText({ structuredContent: { n: 1 } }).text, '{"n":1}');
  assert(toolResultText({ isError: true, content: [] }).isError);
  assert(toolResultText({ content: [{ type: "text", text: "x".repeat(30000) }] }).text.endsWith("[truncated]"));
});

Deno.test("exposed tool names are valid, stable and unique", () => {
  const taken = new Set<string>();
  const id = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
  const a = exposedToolName(id, "search.docs", taken);
  const b = exposedToolName(id, "search_docs", taken);
  assertEquals(a, "m0f1e2d__search_docs");
  assertEquals(b, "m0f1e2d__search_docs_2");
  const long = exposedToolName(id, "x".repeat(200), taken);
  assert(/^[a-zA-Z0-9_-]{1,64}$/.test(long));
});

// A fake Streamable HTTP server: JSON for initialize, SSE for tools/*.
function fakeServer(log: HttpRequest[]): HttpExchange {
  return (req) => {
    log.push(req);
    const msg = JSON.parse(req.body ?? "{}");
    const h = (ct: string) => new Headers({ "content-type": ct, "mcp-session-id": "sess-1" });
    if (msg.method === "initialize") {
      return Promise.resolve({ status: 200, headers: h("application/json"), body: JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", serverInfo: { name: "fake" }, capabilities: { tools: {} } } }) });
    }
    if (msg.method === "notifications/initialized") return Promise.resolve({ status: 202, headers: new Headers(), body: "" });
    if (msg.method === "tools/list") {
      const page = msg.params?.cursor ? [{ name: "delete_item", annotations: { destructiveHint: true } }]
        : [{ name: "get_item", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { id: { type: "string" } } } }];
      const result = msg.params?.cursor ? { tools: page } : { tools: page, nextCursor: "p2" };
      return Promise.resolve({ status: 200, headers: h("text/event-stream"), body: `data: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })}\n\n` });
    }
    if (msg.method === "tools/call") {
      if (msg.params.name === "boom") return Promise.resolve({ status: 200, headers: h("application/json"), body: JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "bad args" } }) });
      return Promise.resolve({ status: 200, headers: h("application/json"), body: JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `item ${msg.params.arguments.id}` }] } }) });
    }
    return Promise.resolve({ status: 200, headers: new Headers(), body: "" });
  };
}

Deno.test("session: initialize, paginated tools/list, tools/call, headers", async () => {
  const log: HttpRequest[] = [];
  const s = new McpSession(validateMcpUrl("https://mcp.example.com/mcp", null), { token: "tok-123", exchange: fakeServer(log) });
  await s.initialize();
  const tools = await s.listTools();
  assertEquals(tools.map((t) => [t.name, t.readOnly]), [["get_item", true], ["delete_item", false]]);
  assertEquals((await s.callTool("get_item", { id: "7" })).text, "item 7");
  await assertRejects(() => s.callTool("boom", {}), McpError, "bad args");
  const last = log[log.length - 1];
  assertEquals(last.headers["Authorization"], "Bearer tok-123");
  assertEquals(last.headers["Mcp-Session-Id"], "sess-1");
  assertEquals(last.headers["MCP-Protocol-Version"], "2025-06-18");
  assertEquals(log[0].headers["MCP-Protocol-Version"], undefined);
});

Deno.test("session: auth failures and redirects are errors", async () => {
  const status = (code: number): HttpExchange => () => Promise.resolve({ status: code, headers: new Headers(), body: "" });
  const ep = validateMcpUrl("https://mcp.example.com/mcp", null);
  await assertRejects(() => new McpSession(ep, { exchange: status(401) }).initialize(), McpError, "unauthorized");
  await assertRejects(() => new McpSession(ep, { exchange: status(302) }).initialize(), McpError, "redirect_not_followed");
  await assertRejects(() => new McpSession(ep, { exchange: status(500) }).initialize(), McpError, "http_500");
});

Deno.test("tool loop: Anthropic and OpenAI request/response shapes", async () => {
  const seen: Record<string, unknown>[] = [];
  const fakeFetch = (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    seen.push(body);
    const anthropic = String(url).includes("anthropic");
    const data = anthropic
      ? { content: [{ type: "text", text: "Checking." }, { type: "tool_use", id: "tu1", name: "m1__get_item", input: { id: "7" } }], stop_reason: "tool_use", usage: { input_tokens: 10, output_tokens: 5 } }
      : { choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "m1__get_item", arguments: '{"id":"7"}' } }] } }], usage: { prompt_tokens: 3, completion_tokens: 2 } };
    return Promise.resolve(new Response(JSON.stringify(data), { status: 200 }));
  };
  const tools = [{ name: "m1__get_item", description: "d", inputSchema: { type: "object", properties: {} } }];
  const a = await toolStep({ provider: "anthropic", apiKey: "k", model: "m", system: "s", messages: [{ role: "user", content: "hi" }], tools, fetcher: fakeFetch as typeof fetch });
  assertEquals(a.toolCall, { id: "tu1", name: "m1__get_item", arguments: { id: "7" } });
  assertEquals((seen[0].tool_choice as Record<string, unknown>).disable_parallel_tool_use, true);
  const am = withToolResult("anthropic", [{ role: "user", content: "hi" }], a.assistantMessage, a.toolCall!, "item 7", false);
  assertEquals((am[2] as { content: Array<Record<string, unknown>> }).content[0].tool_use_id, "tu1");

  const o = await toolStep({ provider: "openai", apiKey: "k", model: "m", system: "s", messages: [{ role: "user", content: "hi" }], tools, fetcher: fakeFetch as typeof fetch });
  assertEquals(o.toolCall, { id: "c1", name: "m1__get_item", arguments: { id: "7" } });
  assertEquals(seen[1].parallel_tool_calls, false);
  const om = withToolResult("openai", [], o.assistantMessage, o.toolCall!, "item 7", false);
  assertEquals(om[1], { role: "tool", tool_call_id: "c1", content: "item 7" });
});

Deno.test({
  name: "live: real MCP server over the pinned TLS connection",
  ignore: !Deno.env.get("LEAH_MCP_LIVE_URL"),
  async fn() {
    const s = new McpSession(validateMcpUrl(Deno.env.get("LEAH_MCP_LIVE_URL")!, null));
    await s.initialize();
    const tools = await s.listTools();
    assert(tools.length > 0);
    await s.close();
  },
});

Deno.test("live: private addresses are refused after DNS", { ignore: !Deno.env.get("LEAH_MCP_LIVE_URL") }, async () => {
  const s = new McpSession(validateMcpUrl("https://localtest.me/mcp", null));
  await assertRejects(() => s.initialize(), McpError, "host_not_public");
  assertThrows(() => validateMcpUrl("https://10.0.0.1/", null));
});
