// Shared authentication helpers for internal/cron edge functions.
//
// Cron endpoints must not be publicly callable. They accept either:
//   - Authorization: Bearer <CRON_SECRET>
//   - X-Cron-Secret: <CRON_SECRET>
//
// If CRON_SECRET is not configured, requests are rejected with 503 to fail closed.

export type AuthFail = { status: number; body: string } | null;

export function requireCronAuth(req: Request): AuthFail {
  const configured = Deno.env.get("CRON_SECRET");
  if (!configured) {
    return { status: 503, body: JSON.stringify({ error: "CRON_SECRET not configured" }) };
  }
  const auth = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "";
  const header = req.headers.get("x-cron-secret") || "";
  const supplied = bearer || header;
  if (!supplied || supplied !== configured) {
    return { status: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }
  return null;
}

// Shared secret for internal service-to-service webhook ingest endpoints.
// Accepts header X-Internal-Secret: <INTERNAL_WEBHOOK_SECRET>
export function requireInternalSecret(req: Request): AuthFail {
  const configured = Deno.env.get("INTERNAL_WEBHOOK_SECRET");
  if (!configured) {
    return { status: 503, body: JSON.stringify({ error: "INTERNAL_WEBHOOK_SECRET not configured" }) };
  }
  const supplied = req.headers.get("x-internal-secret") || "";
  if (!supplied || supplied !== configured) {
    return { status: 403, body: JSON.stringify({ error: "Forbidden" }) };
  }
  return null;
}

// Service-to-service call from an internal worker (e.g. the AI Scanner tick) to a
// function that the gateway still JWT-verifies. The gateway is satisfied by the
// publishable key in Authorization; the real authorization is the X-Cron-Secret header,
// checked here. Returns true only when the header matches CRON_SECRET exactly.
export function hasCronSecretHeader(req: Request): boolean {
  const configured = Deno.env.get("CRON_SECRET");
  if (!configured) return false;
  const header = req.headers.get("x-cron-secret") || "";
  return header.length > 0 && header === configured;
}

// Publishable key for the functions gateway. This project has its legacy
// anon/service_role JWTs disabled (verified 2026-12-07: the gateway answers 401
// "Legacy API keys are disabled"), while an sb_publishable_ key in
// Authorization passes verify_jwt. Prefer the new key; fall back to
// SUPABASE_ANON_KEY only for older environments.
export function getPublishableKey(): string {
  const many = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (many) {
    try {
      const parsed = JSON.parse(many) as Record<string, string>;
      const key = parsed["default"] ?? Object.values(parsed)[0];
      if (key) return key;
    } catch {
      // fall through
    }
  }
  const single = Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (single) return single;
  return Deno.env.get("SUPABASE_ANON_KEY") ?? "";
}

// Headers for an internal worker calling another edge function on behalf of the
// platform (never on behalf of a browser user). The publishable key only gets
// the request past the gateway; X-Cron-Secret is what the callee authorizes.
export function internalCronHeaders(): Record<string, string> {
  const key = getPublishableKey();
  const secret = Deno.env.get("CRON_SECRET") ?? "";
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${key}`,
    apikey: key,
    "x-cron-secret": secret,
  };
}
