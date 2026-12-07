// When an AI that LEAH uses has no credit or its key stops working, the people
// who can fix it are told: platform Owner/Admins for Pulse AI's own keys, the
// business Owner/Admins for a key the business connected. The database keeps
// one alert per AI and sends at most one notification a day for it.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.2";
import { ProviderKnownError } from "./leah-provider-client.ts";

export type KeySource = "byok" | "platform";
export type ProviderSwitch = { provider: string; reason: "no_credit" | "invalid_key" | "forbidden" };

/** The alert reason for a provider error, or null when it is not about the key or its credit. */
export function keyProblem(error: unknown): ProviderSwitch["reason"] | null {
  if (!(error instanceof ProviderKnownError)) return null;
  if (error.status === 402) return "no_credit";
  if (error.status === 401) return "invalid_key";
  if (error.status === 403) return "forbidden";
  return null;
}

/** Errors after which the next AI may be tried: nothing was produced or billed. */
export function canTryNextProvider(error: unknown): boolean {
  return error instanceof ProviderKnownError && [400, 401, 402, 403, 404, 429].includes(error.status);
}

export async function reportKeyProblem(
  admin: SupabaseClient, source: KeySource, workspaceId: string, provider: string, error: unknown,
): Promise<ProviderSwitch | null> {
  const reason = keyProblem(error);
  if (!reason) return null;
  const { error: rpcError } = await admin.rpc("ai_key_alert_report", {
    _scope: source === "byok" ? "workspace" : "platform",
    _workspace_id: source === "byok" ? workspaceId : null,
    _provider: provider,
    _reason: reason,
  });
  if (rpcError) console.warn("[leah] ai_key_alert_report failed", rpcError.code ?? rpcError.message);
  return { provider, reason };
}

export async function clearKeyProblem(admin: SupabaseClient, source: KeySource, workspaceId: string, provider: string): Promise<void> {
  const { error } = await admin.rpc("ai_key_alert_resolve", {
    _scope: source === "byok" ? "workspace" : "platform",
    _workspace_id: source === "byok" ? workspaceId : null,
    _provider: provider,
  });
  if (error) console.warn("[leah] ai_key_alert_resolve failed", error.code ?? error.message);
}
