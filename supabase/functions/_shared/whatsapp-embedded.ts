// WhatsApp Embedded Signup ("connect with one click").
// The business signs in with Facebook in a Meta popup, picks or creates its
// WhatsApp Business Account and phone number, and Meta returns a short-lived
// code plus the WABA and phone-number ids. Here we exchange the code for a
// business token, subscribe Pulse AI's app to the WABA (so whatsapp-webhook
// receives its messages), register the number on the Cloud API and save the
// channel. Needs WHATSAPP_EMBEDDED_CONFIG_ID (Facebook Login for Business
// configuration) plus the app id/secret; without them the option stays hidden.
import type { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { encryptForStorage } from "./token-utils.ts";

type Client = ReturnType<typeof createClient>;

function appCreds() {
  const appId = Deno.env.get("WHATSAPP_APP_ID") || Deno.env.get("META_APP_ID") || "";
  const appSecret = Deno.env.get("WHATSAPP_APP_SECRET") || Deno.env.get("META_APP_SECRET") || "";
  const configId = Deno.env.get("WHATSAPP_EMBEDDED_CONFIG_ID") || "";
  const version = Deno.env.get("META_GRAPH_VERSION") || "v23.0";
  return { appId, appSecret, configId, version };
}

/** Public settings for the browser. Never returns the secret. */
export function embeddedSignupConfig() {
  const { appId, appSecret, configId, version } = appCreds();
  const enabled = !!(appId && appSecret && configId);
  return enabled ? { enabled, app_id: appId, config_id: configId, graph_version: version } : { enabled: false };
}

async function graph(path: string, init: RequestInit & { token?: string } = {}) {
  const { version } = appCreds();
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> ?? {}) };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.body) headers["Content-Type"] = "application/json";
  const res = await fetch(`https://graph.facebook.com/${version}/${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({})) as Record<string, any>;
  return { ok: res.ok, status: res.status, data };
}

const digitsOnly = (v: unknown) => (typeof v === "string" && /^\d{5,30}$/.test(v) ? v : "");

export async function completeEmbeddedSignup(
  sb: Client,
  input: { userId: string; workspaceId: string; businessId: string; body: Record<string, unknown> },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { appId, appSecret, configId } = appCreds();
  if (!appId || !appSecret || !configId) return { status: 503, body: { ok: false, error: "embedded_signup_not_configured" } };

  const code = typeof input.body.code === "string" ? input.body.code.trim() : "";
  const phoneNumberId = digitsOnly(input.body.phone_number_id);
  const wabaId = digitsOnly(input.body.waba_id);
  if (!code || !phoneNumberId || !wabaId) return { status: 400, body: { ok: false, error: "missing_signup_data" } };

  const { data: business } = await sb.from("business_profiles").select("id")
    .eq("id", input.businessId).eq("workspace_id", input.workspaceId).maybeSingle();
  if (!business) return { status: 403, body: { ok: false, error: "business_not_in_workspace" } };

  // 1. Code -> business integration token.
  const tokenRes = await graph(
    `oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&code=${encodeURIComponent(code)}`,
  );
  const token = typeof tokenRes.data.access_token === "string" ? tokenRes.data.access_token : "";
  if (!token) {
    console.error("[wa-embedded] token exchange failed", tokenRes.status, tokenRes.data?.error?.message);
    return { status: 400, body: { ok: false, error: "token_exchange_failed" } };
  }

  // 2. The phone number must belong to the WABA the token can see.
  const phones = await graph(`${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name`, { token });
  const phone = Array.isArray(phones.data.data)
    ? phones.data.data.find((p: { id?: string }) => p.id === phoneNumberId)
    : null;
  if (!phone) {
    console.error("[wa-embedded] phone not in WABA", phones.status, phones.data?.error?.message);
    return { status: 400, body: { ok: false, error: "phone_not_in_account" } };
  }

  // 3. Subscribe Pulse AI's app to the WABA so messages reach whatsapp-webhook.
  const sub = await graph(`${wabaId}/subscribed_apps`, { method: "POST", token });
  if (!sub.ok) {
    console.error("[wa-embedded] subscribe failed", sub.status, sub.data?.error?.message);
    return { status: 400, body: { ok: false, error: "subscribe_failed" } };
  }

  // 4. Register the number on the Cloud API with a fresh two-step PIN.
  //    A number that is already registered answers with an error; that is fine.
  const pin = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  const reg = await graph(`${phoneNumberId}/register`, {
    method: "POST", token, body: JSON.stringify({ messaging_product: "whatsapp", pin }),
  });
  const registered = reg.ok && reg.data?.success !== false;
  if (!registered) console.warn("[wa-embedded] register returned", reg.status, reg.data?.error?.message);

  // 5. Save (or refresh) the channel for this number.
  const settings = {
    phone_number_id: phoneNumberId,
    waba_id: wabaId,
    display_phone_number: phone.display_phone_number ?? null,
    verified_name: phone.verified_name ?? null,
    connected_via: "embedded_signup",
    connected_at: new Date().toISOString(),
    verified: true,
  };
  const credentials: Record<string, string> = { access_token: await encryptForStorage(token) };
  if (registered) credentials.two_step_pin = await encryptForStorage(pin);
  const channelName = (typeof input.body.channel_name === "string" && input.body.channel_name.trim().slice(0, 80))
    || phone.verified_name || "WhatsApp Business";

  const { data: existing } = await sb.from("channels").select("id")
    .eq("workspace_id", input.workspaceId).eq("channel_type", "whatsapp")
    .eq("settings->>phone_number_id", phoneNumberId).limit(1).maybeSingle();

  const row = {
    user_id: input.userId,
    workspace_id: input.workspaceId,
    business_id: input.businessId,
    channel_type: "whatsapp",
    channel_name: channelName,
    connection_mode: "professional",
    account_type: "business",
    is_enabled: true,
    connection_status: "connected",
    last_error: null,
    settings,
    credentials_encrypted: credentials,
    provider_metadata: { source: "whatsapp_embedded_signup", registered },
    updated_at: new Date().toISOString(),
  };
  let channelId: string;
  if ((existing as { id?: string } | null)?.id) {
    channelId = (existing as { id: string }).id;
    const { error } = await sb.from("channels").update(row).eq("id", channelId).eq("workspace_id", input.workspaceId);
    if (error) throw error;
  } else {
    const { data: created, error } = await sb.from("channels").insert(row).select("id").single();
    if (error || !created) throw error || new Error("channel insert failed");
    channelId = (created as { id: string }).id;
  }

  return {
    status: 200,
    body: {
      ok: true,
      channel_id: channelId,
      display_phone_number: settings.display_phone_number,
      verified_name: settings.verified_name,
      registered,
    },
  };
}
