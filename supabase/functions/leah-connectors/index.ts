// Connector credentials and connection checks for the LEAH Plugins page.
// The credential goes straight to Vault (leah_save_connector_credential) and is
// never returned; the page only sees a hint like ••••abcd.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createAdminClient } from "../_shared/admin-client.ts";
import { rejectWorkspaceInjection, resolveLeahSession } from "../_shared/leah-session.ts";
import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { errorCode, openConnectorSession, type ConnectorRow } from "../_shared/leah-connector-tools.ts";

const admin = createAdminClient();
const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: false });

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...getCors(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

async function requireWorkspaceAdmin(userId: string, workspaceId: string): Promise<void> {
  const { data, error } = await admin.rpc("has_workspace_role_for_user", { _user_id: userId, _workspace_id: workspaceId, _roles: ["owner", "admin"] });
  if (error) throw error;
  if (!data) throw new Error("Forbidden: LEAH workspace admin required");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  try {
    const session = await resolveLeahSession(req, admin);
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    rejectWorkspaceInjection(body);
    for (const forbidden of ["secret_id", "secretId", "url"]) {
      if (Object.prototype.hasOwnProperty.call(body, forbidden)) throw new Error(`${forbidden} is server-derived`);
    }
    await requireWorkspaceAdmin(session.userId, session.workspaceId);
    const action = typeof body.action === "string" ? body.action : "";
    const connectorId = typeof body.connector_id === "string" && /^[0-9a-f-]{36}$/i.test(body.connector_id) ? body.connector_id : null;
    if (!connectorId) throw new Error("connector_id is required");

    if (action === "credential.save") {
      const secret = typeof body.secret === "string" ? body.secret.trim() : "";
      if (secret.length < 8 || secret.length > 8000) throw new Error("secret is required");
      const { data, error } = await admin.rpc("leah_save_connector_credential", {
        _workspace_id: session.workspaceId, _user_id: session.userId, _connector_id: connectorId, _secret_value: secret,
      });
      if (error) throw new Error(error.message.includes("credential") || error.message.includes("Connector") ? error.message : "Could not save the credential");
      return json(req, { hint: (data as Record<string, unknown>)?.hint ?? null });
    }

    if (action === "credential.remove") {
      const { error } = await admin.rpc("leah_remove_connector_credential", { _workspace_id: session.workspaceId, _user_id: session.userId, _connector_id: connectorId });
      if (error) throw new Error("Could not remove the credential");
      return json(req, { removed: true });
    }

    if (action === "connector.test") {
      const { data: row, error } = await admin.from("leah_workspace_connectors")
        .select("id, name, url, auth_type, secret_id, kind")
        .eq("id", connectorId).eq("workspace_id", session.workspaceId).maybeSingle();
      if (error) throw error;
      if (!row || row.kind !== "mcp_server" || !row.url) return json(req, { error: "Connector not found" }, 404);
      let ok = false;
      let code: string | null = null;
      let tools: Array<{ name: string; title: string | null; access: "read" | "write" }> = [];
      try {
        const mcp = await openConnectorSession(admin, session.workspaceId, session.userId, row as ConnectorRow);
        try {
          tools = (await mcp.listTools()).map((t) => ({ name: t.name, title: t.title, access: t.readOnly ? "read" : "write" }));
          ok = true;
        } finally { await mcp.close(); }
      } catch (e) {
        code = errorCode(e);
      }
      await admin.from("leah_workspace_connectors").update({
        last_checked_at: new Date().toISOString(), last_check_status: ok ? "ok" : "failed",
        last_check_error: code, tool_count: ok ? tools.length : null,
      }).eq("id", connectorId);
      return json(req, { ok, error_code: code, tools });
    }

    return json(req, { error: "Unknown action" }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal error";
    const status = message.includes("session") ? 401 : message.startsWith("Forbidden") ? 403 :
      message.includes("required") || message.includes("server-derived") || message.includes("credential") || message.includes("Connector") ? 400 : 500;
    return json(req, { error: status === 500 ? "Internal LEAH connector error" : message }, status);
  }
});
