// Approved workspace connectors (MCP servers) as tools for the LEAH chat.
// Credentials come from Vault only; tool calls are audited in
// leah_connector_tool_calls.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { McpError, McpSession, parseAllowList, validateMcpUrl, type HttpExchange, type McpTool } from "./leah-mcp-client.ts";

export type ConnectorRow = {
  id: string;
  name: string;
  url: string;
  auth_type: "none" | "oauth" | "api_key";
  secret_id: string | null;
};

export type ExposedTool = {
  /** Name shown to the model: ^[a-zA-Z0-9_-]{1,64}$, stable per connector id and tool. */
  exposedName: string;
  connectorId: string;
  connectorName: string;
  tool: McpTool;
};

export type ConnectorToolset = {
  tools: ExposedTool[];
  sessions: Map<string, McpSession>;
  errors: Array<{ connectorId: string; connectorName: string; code: string }>;
  close: () => Promise<void>;
};

export const MAX_EXPOSED_TOOLS = 100;
const LIST_TIMEOUT_MS = 10_000;

export function connectorSecretAlias(connectorId: string): string {
  return `mcp-${connectorId.replace(/-/g, "").toLowerCase()}`;
}

export function exposedToolName(connectorId: string, toolName: string, taken: Set<string>): string {
  const prefix = `m${connectorId.replace(/-/g, "").slice(0, 6)}__`;
  const base = toolName.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64 - prefix.length) || "tool";
  let name = prefix + base;
  for (let i = 2; taken.has(name); i++) {
    const suffix = `_${i}`;
    name = prefix + base.slice(0, 64 - prefix.length - suffix.length) + suffix;
  }
  taken.add(name);
  return name;
}

export async function loadActiveConnectors(admin: SupabaseClient, workspaceId: string): Promise<ConnectorRow[]> {
  const { data, error } = await admin.from("leah_workspace_connectors")
    .select("id, name, url, auth_type, secret_id")
    .eq("workspace_id", workspaceId).eq("kind", "mcp_server").eq("status", "active")
    .order("created_at", { ascending: true }).limit(10);
  if (error) throw error;
  return (data ?? []) as ConnectorRow[];
}

/** Reads the connector's credential from Vault and checks it belongs to this connector. */
export async function connectorToken(admin: SupabaseClient, workspaceId: string, userId: string, row: ConnectorRow): Promise<string | null> {
  if (row.auth_type === "none") return null;
  if (!row.secret_id) throw new McpError("credential_missing");
  const { data: reg, error: regError } = await admin.from("leah_secret_registry")
    .select("alias, provider, status").eq("id", row.secret_id).eq("workspace_id", workspaceId).maybeSingle();
  if (regError) throw regError;
  if (!reg || reg.status !== "active" || reg.alias !== connectorSecretAlias(row.id) || reg.provider !== "mcp_connector") {
    throw new McpError("credential_mismatch");
  }
  const { data, error } = await admin.rpc("leah_vault_read_for_runtime", {
    _workspace_id: workspaceId, _user_id: userId, _secret_id: row.secret_id, _execution_id: null,
  });
  if (error || typeof data !== "string" || !data) throw new McpError("credential_unavailable");
  return data;
}

export async function openConnectorSession(
  admin: SupabaseClient, workspaceId: string, userId: string, row: ConnectorRow,
  opts: { exchange?: HttpExchange; timeoutMs?: number } = {},
): Promise<McpSession> {
  const endpoint = validateMcpUrl(row.url, parseAllowList(Deno.env.get("LEAH_MCP_ALLOWED_HOSTS")));
  const token = await connectorToken(admin, workspaceId, userId, row);
  const session = new McpSession(endpoint, { token, exchange: opts.exchange, timeoutMs: opts.timeoutMs });
  await session.initialize();
  return session;
}

export function errorCode(error: unknown): string {
  if (error instanceof McpError) return error.code;
  return "connector_error";
}

/** Opens every active connector in parallel and lists its tools. Failing connectors are skipped. */
export async function openConnectorToolset(
  admin: SupabaseClient, workspaceId: string, userId: string,
  opts: { exchange?: HttpExchange; rows?: ConnectorRow[] } = {},
): Promise<ConnectorToolset> {
  const rows = opts.rows ?? await loadActiveConnectors(admin, workspaceId);
  const sessions = new Map<string, McpSession>();
  const errors: ConnectorToolset["errors"] = [];
  const listed = await Promise.all(rows.map(async (row) => {
    try {
      const session = await openConnectorSession(admin, workspaceId, userId, row, { exchange: opts.exchange, timeoutMs: LIST_TIMEOUT_MS });
      sessions.set(row.id, session);
      return { row, tools: await session.listTools() };
    } catch (error) {
      errors.push({ connectorId: row.id, connectorName: row.name, code: errorCode(error) });
      return { row, tools: [] as McpTool[] };
    }
  }));
  const taken = new Set<string>();
  const tools: ExposedTool[] = [];
  for (const { row, tools: list } of listed) {
    for (const tool of list) {
      if (tools.length >= MAX_EXPOSED_TOOLS) break;
      tools.push({ exposedName: exposedToolName(row.id, tool.name, taken), connectorId: row.id, connectorName: row.name, tool });
    }
  }
  return {
    tools, sessions, errors,
    close: async () => { await Promise.all([...sessions.values()].map((s) => s.close())); },
  };
}

const MAX_AUDIT_ARGS = 8 * 1024;

export function boundedArguments(args: Record<string, unknown>): Record<string, unknown> {
  const text = JSON.stringify(args);
  return text.length <= MAX_AUDIT_ARGS ? args : { _truncated: true, preview: text.slice(0, MAX_AUDIT_ARGS) };
}

export type AuditStatus = "started" | "awaiting_confirmation" | "succeeded" | "failed" | "rejected" | "expired";

/** Records a tool call before it runs. Fails closed: no audit row, no call. */
export async function startToolAudit(admin: SupabaseClient, row: {
  workspace_id: string; user_id: string; thread_id: string | null; connector_id: string | null; connector_name: string;
  confirmation_id?: string | null; tool_name: string; access: "read" | "write"; status: "started" | "awaiting_confirmation";
  arguments: Record<string, unknown>; provider: string; model: string;
}): Promise<string> {
  const { data, error } = await admin.from("leah_connector_tool_calls").insert({
    ...row, arguments: boundedArguments(row.arguments),
  }).select("id").single();
  if (error || !data) throw new Error("LEAH tool audit unavailable");
  return data.id as string;
}

export async function finishToolAudit(admin: SupabaseClient, id: string, outcome: {
  status: AuditStatus; result_excerpt?: string | null; error_code?: string | null; duration_ms?: number | null;
}): Promise<void> {
  const { error } = await admin.from("leah_connector_tool_calls").update({
    status: outcome.status,
    result_excerpt: outcome.result_excerpt ? outcome.result_excerpt.slice(0, 2000) : null,
    error_code: outcome.error_code ? outcome.error_code.slice(0, 120) : null,
    duration_ms: outcome.duration_ms ?? null,
    completed_at: new Date().toISOString(),
  }).eq("id", id);
  if (error) console.error("leah tool audit update failed", error.message);
}
