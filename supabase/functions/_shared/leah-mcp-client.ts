// Server-side MCP client for LEAH workspace connectors (Streamable HTTP).
//
// Safety rules, all enforced here and not by the caller:
// - https only, a public DNS hostname (no IP literals, no localhost/.local),
//   optional platform allow-list (LEAH_MCP_ALLOWED_HOSTS);
// - the TCP connection is pinned to an address that was checked to be public
//   (no private, loopback, link-local or reserved ranges), then upgraded to TLS
//   with the original hostname, so DNS cannot change between check and use;
// - redirects are never followed; every request has a deadline; response
//   headers and bodies are capped; tool lists, schemas and results are capped.
import { connectTlsToPublicHostname, validatePublicHostnameSyntax } from "./public-network-guard.ts";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
const KNOWN_PROTOCOL_VERSIONS = new Set(["2025-06-18", "2025-03-26", "2024-11-05"]);

export const MCP_LIMITS = {
  requestTimeoutMs: 15_000,
  maxHeaderBytes: 32 * 1024,
  maxResponseBytes: 1024 * 1024,
  maxToolsPerServer: 64,
  maxToolPages: 4,
  maxSchemaBytes: 16 * 1024,
  maxDescriptionChars: 1000,
  maxResultChars: 20_000,
};

export class McpError extends Error {
  constructor(public code: string, message?: string) {
    super(message ?? code);
    this.name = "McpError";
  }
}

export type McpEndpoint = { url: URL; host: string; port: number; target: string };

/** Parses LEAH_MCP_ALLOWED_HOSTS: comma separated hosts, "*.example.com" for subdomains. */
export function parseAllowList(raw: string | undefined | null): string[] | null {
  const items = (raw ?? "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
  return items.length ? items : null;
}

export function hostAllowed(host: string, allow: string[] | null): boolean {
  if (!allow) return true;
  const h = host.toLowerCase();
  return allow.some((entry) => entry.startsWith("*.") ? h.endsWith(entry.slice(1)) && h.length > entry.length - 1 : h === entry);
}

export function validateMcpUrl(raw: string, allow: string[] | null): McpEndpoint {
  let url: URL;
  try { url = new URL(raw); } catch { throw new McpError("invalid_url"); }
  if (url.protocol !== "https:") throw new McpError("https_required");
  if (url.username || url.password) throw new McpError("credentials_in_url");
  const hostname = url.hostname.toLowerCase();
  if (hostname.startsWith("[") || /^\d+(\.\d+){3}$/.test(hostname)) throw new McpError("ip_literal_not_allowed");
  let host: string;
  try { host = validatePublicHostnameSyntax(hostname); } catch { throw new McpError("host_not_public"); }
  if (!hostAllowed(host, allow)) throw new McpError("host_not_allowed");
  const port = url.port ? Number(url.port) : 443;
  if (!(port === 443 || port === 8443 || (port >= 1024 && port <= 65535))) throw new McpError("port_not_allowed");
  url.hash = "";
  return { url, host, port, target: `${url.pathname || "/"}${url.search}` };
}

// ---------------------------------------------------------------- HTTP/1.1

export type HttpResponse = { status: number; headers: Headers; body: string };
export type HttpRequest = {
  method: "POST" | "DELETE";
  endpoint: McpEndpoint;
  headers: Record<string, string>;
  body?: string;
  deadline: number;
  /** Lets a streamed (SSE) response finish as soon as the awaited message arrived. */
  done?: (contentType: string, bodySoFar: string) => boolean;
};
export type HttpExchange = (req: HttpRequest) => Promise<HttpResponse>;

const enc = new TextEncoder();
const dec = new TextDecoder();

function concat(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBufferLike> {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function indexOfSeq(buf: Uint8Array, seq: number[], from = 0): number {
  outer: for (let i = from; i <= buf.length - seq.length; i++) {
    for (let j = 0; j < seq.length; j++) if (buf[i + j] !== seq[j]) continue outer;
    return i;
  }
  return -1;
}
const CRLF = [13, 10];
const CRLFCRLF = [13, 10, 13, 10];

/** Decodes a chunked body seen so far. Returns null when it is malformed. */
export function decodeChunked(raw: Uint8Array): { data: Uint8Array; complete: boolean } | null {
  let pos = 0;
  let data: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
  while (true) {
    const lineEnd = indexOfSeq(raw, CRLF, pos);
    if (lineEnd < 0) return { data, complete: false };
    const sizeText = dec.decode(raw.subarray(pos, lineEnd)).split(";")[0].trim();
    if (!/^[0-9a-fA-F]{1,8}$/.test(sizeText)) return null;
    const size = parseInt(sizeText, 16);
    if (size === 0) return { data, complete: true };
    const start = lineEnd + 2;
    if (raw.length < start + size + 2) {
      return { data: concat(data, raw.subarray(start, Math.min(raw.length, start + size))), complete: false };
    }
    data = concat(data, raw.subarray(start, start + size));
    pos = start + size + 2;
  }
}

function parseHead(head: string): { status: number; headers: Headers } {
  const lines = head.split("\r\n");
  const m = lines[0].match(/^HTTP\/1\.[01] (\d{3})/);
  if (!m) throw new McpError("bad_http_response");
  const headers = new Headers();
  for (const line of lines.slice(1)) {
    const i = line.indexOf(":");
    if (i > 0) {
      try { headers.append(line.slice(0, i).trim(), line.slice(i + 1).trim()); } catch { /* skip invalid header */ }
    }
  }
  return { status: Number(m[1]), headers };
}

/** HTTP/1.1 over a TLS socket pinned to a validated public address. */
export const pinnedHttpsExchange: HttpExchange = async (req) => {
  const remaining = () => req.deadline - Date.now();
  if (remaining() <= 0) throw new McpError("timeout");
  let conn: Deno.TlsConn | null = null;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; try { conn?.close(); } catch { /* closed */ } }, remaining());
  try {
    conn = await Promise.race([
      connectTlsToPublicHostname(req.endpoint.host, req.endpoint.port),
      new Promise<never>((_, reject) => setTimeout(() => reject(new McpError("timeout")), Math.max(1, remaining()))),
    ]).catch((error) => {
      if (error instanceof McpError) throw error;
      const msg = error instanceof Error ? error.message : "";
      throw new McpError(/private|reserved|public/i.test(msg) ? "host_not_public" : "connect_failed");
    });
    const hostHeader = req.endpoint.port === 443 ? req.endpoint.host : `${req.endpoint.host}:${req.endpoint.port}`;
    const bodyBytes = req.body !== undefined ? enc.encode(req.body) : null;
    const headerLines = [
      `${req.method} ${req.endpoint.target} HTTP/1.1`,
      `Host: ${hostHeader}`,
      "Connection: close",
      "Accept-Encoding: identity",
      "User-Agent: PulseAI-LEAH-MCP/1.0",
      ...Object.entries(req.headers).filter(([k, v]) => !/[\r\n]/.test(k + v)).map(([k, v]) => `${k}: ${v}`),
      ...(bodyBytes ? [`Content-Length: ${bodyBytes.length}`] : []),
    ];
    let out: Uint8Array<ArrayBufferLike> = enc.encode(headerLines.join("\r\n") + "\r\n\r\n");
    if (bodyBytes) out = concat(out, bodyBytes);
    for (let written = 0; written < out.length;) written += await conn.write(out.subarray(written));

    let raw: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    let headEnd = -1;
    let status = 0;
    let headers = new Headers();
    const chunk = new Uint8Array(16 * 1024);
    while (true) {
      const n = await conn.read(chunk);
      if (n !== null) raw = concat(raw, chunk.subarray(0, n));
      if (headEnd < 0) {
        headEnd = indexOfSeq(raw, CRLFCRLF);
        if (headEnd < 0) {
          if (raw.length > MCP_LIMITS.maxHeaderBytes) throw new McpError("response_headers_too_large");
          if (n === null) throw new McpError("bad_http_response");
          continue;
        }
        ({ status, headers } = parseHead(dec.decode(raw.subarray(0, headEnd))));
        if (status === 100) { raw = raw.subarray(headEnd + 4); headEnd = -1; continue; }
      }
      const bodyRaw = raw.subarray(headEnd + 4);
      const chunked = (headers.get("transfer-encoding") ?? "").toLowerCase().includes("chunked");
      const length = headers.get("content-length");
      let body: Uint8Array;
      let complete = n === null;
      if (chunked) {
        const decoded = decodeChunked(bodyRaw);
        if (!decoded) throw new McpError("bad_http_response");
        body = decoded.data;
        complete = complete || decoded.complete;
      } else if (length !== null && /^\d+$/.test(length)) {
        const total = Number(length);
        if (total > MCP_LIMITS.maxResponseBytes) throw new McpError("response_too_large");
        body = bodyRaw.subarray(0, total);
        complete = complete || bodyRaw.length >= total;
      } else {
        body = bodyRaw;
      }
      if (body.length > MCP_LIMITS.maxResponseBytes) throw new McpError("response_too_large");
      if (status === 204 || status === 304 || req.method === "DELETE" && status >= 200) complete = complete || true;
      const text = dec.decode(body);
      if (!complete && req.done && req.done(headers.get("content-type") ?? "", text)) complete = true;
      if (complete) return { status, headers, body: text };
    }
  } catch (error) {
    if (timedOut) throw new McpError("timeout");
    if (error instanceof McpError) throw error;
    throw new McpError("network_error");
  } finally {
    clearTimeout(timer);
    try { conn?.close(); } catch { /* closed */ }
  }
};

// ---------------------------------------------------------------- JSON-RPC

/** Parses the messages of an SSE body (only complete events). */
export function parseSseMessages(body: string): unknown[] {
  const out: unknown[] = [];
  const events = body.replace(/\r\n/g, "\n").split("\n\n");
  events.pop(); // the last part may be an incomplete event
  for (const event of events) {
    const data = event.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
    if (!data) continue;
    try { out.push(JSON.parse(data)); } catch { /* skip non-JSON events */ }
  }
  return out;
}

function findResponse(messages: unknown[], id: number): Record<string, unknown> | null {
  for (const m of messages.flatMap((x) => Array.isArray(x) ? x : [x])) {
    if (m && typeof m === "object" && (m as Record<string, unknown>).id === id &&
      ("result" in (m as object) || "error" in (m as object))) return m as Record<string, unknown>;
  }
  return null;
}

// ---------------------------------------------------------------- tools

export type McpTool = {
  name: string;
  title: string | null;
  description: string;
  inputSchema: Record<string, unknown>;
  /** true only when the server marks it read-only and nothing suggests otherwise. */
  readOnly: boolean;
};

// A tool whose name suggests a change is treated as a write even if the server
// says readOnlyHint: annotations come from the (untrusted) server.
const WRITE_VERBS = new Set(["create", "update", "upsert", "delete", "remove", "destroy", "drop", "write", "edit", "modify",
  "patch", "put", "post", "send", "publish", "insert", "set", "add", "move", "rename", "archive", "cancel", "refund", "pay",
  "charge", "transfer", "upload", "deploy", "execute", "exec", "run", "approve", "reject", "invite", "revoke", "merge",
  "close", "reset", "purge", "save", "submit", "trigger", "assign", "book", "order", "buy", "sell", "grant"]);

export function classifyReadOnly(name: string, annotations: unknown): boolean {
  const a = annotations && typeof annotations === "object" ? annotations as Record<string, unknown> : {};
  if (a.readOnlyHint !== true) return false;
  if (a.destructiveHint === true) return false;
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return !words.some((w) => WRITE_VERBS.has(w));
}

export function normalizeTool(raw: unknown): McpTool | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  if (typeof t.name !== "string" || !t.name.trim() || t.name.length > 128) return null;
  let schema = t.inputSchema && typeof t.inputSchema === "object" && !Array.isArray(t.inputSchema)
    ? { ...(t.inputSchema as Record<string, unknown>) } : {};
  if (JSON.stringify(schema).length > MCP_LIMITS.maxSchemaBytes) return null;
  if (schema.type !== "object") schema = { type: "object", properties: {} };
  if (!schema.properties || typeof schema.properties !== "object") schema.properties = {};
  delete schema.$schema;
  const annotations = t.annotations;
  const title = typeof t.title === "string" ? t.title.slice(0, 200)
    : annotations && typeof annotations === "object" && typeof (annotations as Record<string, unknown>).title === "string"
    ? String((annotations as Record<string, unknown>).title).slice(0, 200) : null;
  return {
    name: t.name,
    title,
    description: (typeof t.description === "string" ? t.description : "").slice(0, MCP_LIMITS.maxDescriptionChars),
    inputSchema: schema,
    readOnly: classifyReadOnly(t.name, annotations),
  };
}

/** Turns a tools/call result into bounded text for the model. */
export function toolResultText(result: unknown): { text: string; isError: boolean } {
  const r = result && typeof result === "object" ? result as Record<string, unknown> : {};
  const parts: string[] = [];
  for (const item of Array.isArray(r.content) ? r.content : []) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    if (c.type === "text" && typeof c.text === "string") parts.push(c.text);
    else if (c.type === "resource" && c.resource && typeof c.resource === "object") {
      const res = c.resource as Record<string, unknown>;
      parts.push(typeof res.text === "string" ? res.text : `[resource ${String(res.uri ?? "")}]`);
    } else if (c.type === "resource_link") parts.push(`[link ${String(c.uri ?? "")}]`);
    else if (typeof c.type === "string") parts.push(`[${c.type} omitted]`);
  }
  if (!parts.length && r.structuredContent !== undefined) parts.push(JSON.stringify(r.structuredContent));
  let text = parts.join("\n").trim() || "(no content)";
  if (text.length > MCP_LIMITS.maxResultChars) text = text.slice(0, MCP_LIMITS.maxResultChars) + "\n[truncated]";
  return { text, isError: r.isError === true };
}

// ---------------------------------------------------------------- session

export class McpSession {
  private sessionId: string | null = null;
  private protocolVersion: string | null = null;
  private nextId = 1;
  serverName: string | null = null;

  constructor(
    private endpoint: McpEndpoint,
    private opts: { token?: string | null; exchange?: HttpExchange; timeoutMs?: number } = {},
  ) {}

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream",
    };
    if (this.protocolVersion) h["MCP-Protocol-Version"] = this.protocolVersion;
    if (this.sessionId) h["Mcp-Session-Id"] = this.sessionId;
    if (this.opts.token) h["Authorization"] = `Bearer ${this.opts.token}`;
    return h;
  }

  private async send(method: string, params: unknown, notification = false): Promise<Record<string, unknown> | null> {
    const exchange = this.opts.exchange ?? pinnedHttpsExchange;
    const id = notification ? 0 : this.nextId++;
    const message = notification ? { jsonrpc: "2.0", method, ...(params ? { params } : {}) }
      : { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) };
    const res = await exchange({
      method: "POST",
      endpoint: this.endpoint,
      headers: this.headers(),
      body: JSON.stringify(message),
      deadline: Date.now() + (this.opts.timeoutMs ?? MCP_LIMITS.requestTimeoutMs),
      done: notification ? undefined : (ct, text) => ct.includes("text/event-stream") && !!findResponse(parseSseMessages(text), id),
    });
    if (res.status === 401 || res.status === 403) throw new McpError("unauthorized");
    if (res.status === 404 && this.sessionId) throw new McpError("session_expired");
    if (res.status >= 300 && res.status < 400) throw new McpError("redirect_not_followed");
    if (res.status < 200 || res.status >= 300) throw new McpError(`http_${res.status}`);
    const sid = res.headers.get("mcp-session-id");
    if (sid && /^[\x21-\x7e]{1,200}$/.test(sid)) this.sessionId = sid;
    if (notification) return null;
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    let messages: unknown[];
    if (ct.includes("text/event-stream")) messages = parseSseMessages(res.body + "\n\n");
    else {
      try { messages = [JSON.parse(res.body)]; } catch { throw new McpError("bad_json"); }
    }
    const response = findResponse(messages, id);
    if (!response) throw new McpError("no_response");
    if (response.error) {
      const e = response.error as Record<string, unknown>;
      throw new McpError("rpc_error", String(e?.message ?? "error").slice(0, 300));
    }
    const result = response.result;
    return result && typeof result === "object" ? result as Record<string, unknown> : {};
  }

  async initialize(): Promise<void> {
    const result = await this.send("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "pulse-ai-leah", version: "1.0.0" },
    });
    const version = typeof result?.protocolVersion === "string" ? result.protocolVersion : MCP_PROTOCOL_VERSION;
    if (!KNOWN_PROTOCOL_VERSIONS.has(version)) throw new McpError("unsupported_protocol_version");
    this.protocolVersion = version;
    const info = result?.serverInfo as Record<string, unknown> | undefined;
    this.serverName = typeof info?.name === "string" ? info.name.slice(0, 100) : null;
    await this.send("notifications/initialized", null, true);
  }

  async listTools(): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MCP_LIMITS.maxToolPages; page++) {
      const result = await this.send("tools/list", cursor ? { cursor } : {});
      for (const raw of Array.isArray(result?.tools) ? result.tools : []) {
        const tool = normalizeTool(raw);
        if (tool && !tools.some((t) => t.name === tool.name)) tools.push(tool);
        if (tools.length >= MCP_LIMITS.maxToolsPerServer) return tools;
      }
      cursor = typeof result?.nextCursor === "string" && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const result = await this.send("tools/call", { name, arguments: args });
    return toolResultText(result);
  }

  /** Ends the server session; best effort. */
  async close(): Promise<void> {
    if (!this.sessionId) return;
    const exchange = this.opts.exchange ?? pinnedHttpsExchange;
    try {
      await exchange({ method: "DELETE", endpoint: this.endpoint, headers: this.headers(), deadline: Date.now() + 2000 });
    } catch { /* ignore */ }
    this.sessionId = null;
  }
}
