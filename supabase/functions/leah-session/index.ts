import { serve } from "https://deno.land/std@0.190.0/http/server.ts";

import { createAdminClient } from "../_shared/admin-client.ts";
import { randomSessionToken, sha256Hex } from "../_shared/leah-session.ts";
import { buildCorsHeaders } from "../_shared/security-headers.ts";
import { createPayPalSubscription, ensurePayPalPlan, paypalToken } from "../_shared/leah-paypal.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_TTL_MS = 60 * 60 * 1000;
const HANDOFF_TTL_MS = 60 * 1000;
const ACTIVE_ENTITLEMENT_STATUSES = new Set(["trial", "active", "grace"]);
const ADMIN_ROLES = new Set(["admin", "super_admin"]);

const admin = createAdminClient();
const getCors = (req: Request) => buildCorsHeaders(req, { allowAnyOrigin: false });

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...getCors(req),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
    },
  });
}

function publicError(message: string, status: number): string {
  if (status === 500) return "Internal LEAH session error";
  if (message === "Not authenticated") return message;
  return message;
}

const BILLING_ORIGINS = new Set(["https://pulse-bos.com", "https://www.pulse-bos.com"]);

function billingOrigin(req: Request): string {
  const origin = req.headers.get("origin") ?? "";
  if (BILLING_ORIGINS.has(origin)) return origin;
  try {
    const u = new URL(origin);
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return u.origin;
  } catch { /* fall through */ }
  const configured = Deno.env.get("PUBLIC_SITE_URL") ?? "";
  return BILLING_ORIGINS.has(configured) ? configured : "https://pulse-bos.com";
}

async function stripePost(path: string, form: URLSearchParams, key: string): Promise<Record<string, unknown>> {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) {
    console.error("[LEAH-BILLING] Stripe error", path, res.status);
    throw new Error("Payment provider rejected the request");
  }
  return data;
}

// LEAH is bought separately from the Pulse AI plans. These actions work before
// the workspace has an entitlement, so they sit ahead of the entitlement gate.
async function handleBilling(
  req: Request,
  action: string,
  body: Record<string, unknown>,
  user: { id: string; email?: string | null },
  workspaceId: string,
): Promise<Response> {
  const { data: entitlement, error: entitlementError } = await admin
    .from("leah_workspace_entitlements")
    .select("status, valid_until, billing_provider, billing_customer_ref, billing_subscription_ref")
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  if (entitlementError) throw entitlementError;

  if (action === "billing.plans") {
    const { data: plans, error } = await admin
      .from("leah_billing_plans")
      .select("plan_key, name, description, concurrency_limit, included_monthly_tokens, storage_bytes_limit, included_monthly_deploys, ai_funding_mode, points_per_month, monthly_price_all, monthly_price_eur, monthly_price_usd")
      .eq("is_active", true)
      .not("monthly_price_eur", "is", null)
      .order("sort_order")
      .order("plan_key");
    if (error) throw error;
    return json(req, {
      plans: plans ?? [],
      entitlement: entitlement
        ? { status: entitlement.status, valid_until: entitlement.valid_until, can_manage: Boolean(entitlement.billing_customer_ref) || entitlement.billing_provider === "paypal" }
        : null,
    });
  }

  // Buying or managing a subscription is for the workspace owner or admin only.
  const { data: canBill, error: billError } = await admin.rpc("has_workspace_role_for_user", {
    _user_id: user.id,
    _workspace_id: workspaceId,
    _roles: ["owner", "admin"],
  });
  if (billError) throw billError;
  if (!canBill) return json(req, { error: "Only a workspace owner or admin can manage LEAH billing" }, 403);

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  const origin = billingOrigin(req);

  if (action === "billing.portal" && entitlement?.billing_provider === "paypal") {
    // PayPal subscribers cancel or change their payment method in their own PayPal account.
    return json(req, { url: "https://www.paypal.com/myaccount/autopay/" });
  }

  if (action === "billing.portal") {
    if (!stripeKey) return json(req, { error: "stripe_unavailable" }, 503);
    if (!entitlement?.billing_customer_ref || entitlement.billing_provider !== "stripe") {
      return json(req, { error: "No LEAH subscription to manage" }, 404);
    }
    const session = await stripePost("billing_portal/sessions", new URLSearchParams({
      customer: String(entitlement.billing_customer_ref),
      return_url: `${origin}/leah`,
    }), stripeKey);
    return json(req, { url: session.url });
  }

  if (action === "billing.checkout") {
    const planKey = typeof body.plan_key === "string" ? body.plan_key.trim() : "";
    if (!/^[a-z0-9_]{2,40}$/.test(planKey)) throw new Error("plan_key is required");

    const active = entitlement && ACTIVE_ENTITLEMENT_STATUSES.has(entitlement.status) &&
      !(entitlement.valid_until && Date.parse(entitlement.valid_until) <= Date.now());
    if (active && entitlement?.billing_provider) {
      return json(req, { error: "LEAH is already active for this workspace" }, 409);
    }

    const provider = body.provider === "stripe" ? "stripe" : "paypal";
    const { data: plan, error: planError } = await admin
      .from("leah_billing_plans")
      .select("plan_key, name, stripe_price_id, is_active, monthly_price_eur, paypal_plan_id, paypal_plan_price_eur")
      .eq("plan_key", planKey)
      .maybeSingle();
    if (planError) throw planError;
    if (!plan || !plan.is_active) return json(req, { error: "This LEAH plan is not available" }, 404);

    if (provider === "paypal") {
      if (!plan.monthly_price_eur) return json(req, { error: "This LEAH plan is not available" }, 404);
      let approveUrl: string;
      try {
        const token = await paypalToken();
        const ensured = await ensurePayPalPlan(token, {
          plan_key: plan.plan_key,
          name: plan.name,
          monthly_price_eur: Number(plan.monthly_price_eur),
          paypal_plan_id: plan.paypal_plan_id,
          paypal_plan_price_eur: plan.paypal_plan_price_eur === null ? null : Number(plan.paypal_plan_price_eur),
        });
        if (ensured.created) {
          const { error: saveError } = await admin
            .from("leah_billing_plans")
            .update({ paypal_plan_id: ensured.planId, paypal_plan_price_eur: plan.monthly_price_eur, updated_at: new Date().toISOString() })
            .eq("plan_key", plan.plan_key);
          if (saveError) throw saveError;
        }
        approveUrl = await createPayPalSubscription(token, {
          planId: ensured.planId,
          workspaceId,
          planKey: plan.plan_key,
          email: user.email,
          returnUrl: `${origin}/leah?billing=success`,
          cancelUrl: `${origin}/leah?billing=cancelled`,
        });
      } catch (e) {
        if (e instanceof Error && e.message === "paypal_unavailable") return json(req, { error: "paypal_unavailable" }, 503);
        throw e;
      }
      return json(req, { url: approveUrl });
    }

    if (!stripeKey) return json(req, { error: "stripe_unavailable" }, 503);
    if (!plan.stripe_price_id) return json(req, { error: "This LEAH plan is not available" }, 404);

    const metadata: Record<string, string> = {
      product: "leah",
      workspace_id: workspaceId,
      leah_plan_key: plan.plan_key,
      user_id: user.id,
    };
    const form = new URLSearchParams({
      mode: "subscription",
      "line_items[0][price]": plan.stripe_price_id,
      "line_items[0][quantity]": "1",
      success_url: `${origin}/leah?billing=success`,
      cancel_url: `${origin}/leah?billing=cancelled`,
      client_reference_id: workspaceId,
      allow_promotion_codes: "true",
    });
    if (entitlement?.billing_customer_ref && entitlement.billing_provider === "stripe") {
      form.set("customer", String(entitlement.billing_customer_ref));
    } else if (user.email) {
      form.set("customer_email", user.email);
    }
    for (const [k, v] of Object.entries(metadata)) {
      form.set(`metadata[${k}]`, v);
      form.set(`subscription_data[metadata][${k}]`, v);
    }
    const session = await stripePost("checkout/sessions", form, stripeKey);
    if (typeof session.url !== "string") throw new Error("Payment provider returned no checkout link");
    return json(req, { url: session.url });
  }

  throw new Error("Invalid LEAH billing action");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) throw new Error("Not authenticated");

    const jwt = authHeader.slice("Bearer ".length);
    const { data: { user }, error: userError } = await admin.auth.getUser(jwt);
    if (userError || !user) throw new Error("Not authenticated");

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const workspaceId = body.workspace_id;
    if (typeof workspaceId !== "string" || !UUID_RE.test(workspaceId)) {
      throw new Error("workspace_id is required for session issuance");
    }
    const mode = body.mode === undefined ? "direct" : body.mode;
    if (mode !== "direct" && mode !== "handoff") throw new Error("Invalid LEAH session mode");

    const { data: hasAccess, error: accessError } = await admin.rpc("has_workspace_role_for_user", {
      _user_id: user.id,
      _workspace_id: workspaceId,
      _roles: ["owner", "admin", "member"],
    });
    if (accessError) throw accessError;
    if (!hasAccess) return json(req, { error: "Workspace access denied" }, 403);

    const { data: resolvedRole, error: roleError } = await admin.rpc("leah_role_for_user", {
      _user_id: user.id,
      _workspace_id: workspaceId,
    });
    if (roleError) throw roleError;

    // Platform admin roles are authoritative for the free LEAH entitlement path.
    // Workspace membership is still required above to keep tenant isolation intact.
    const { data: globalRoles, error: globalRoleError } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id);
    if (globalRoleError) throw globalRoleError;
    const role = (globalRoles ?? []).some((row) => row.role === "super_admin")
      ? "super_admin"
      : (globalRoles ?? []).some((row) => row.role === "admin")
      ? "admin"
      : resolvedRole;
    if (!role) return json(req, { error: "Workspace access denied" }, 403);

    const billingAction = typeof body.action === "string" ? body.action : "";
    if (billingAction.startsWith("billing.")) {
      return await handleBilling(req, billingAction, body, user, workspaceId);
    }

    const isAdmin = ADMIN_ROLES.has(role);
    const { data: entitlement, error: entitlementError } = await admin
      .from("leah_workspace_entitlements")
      .select("status, valid_until, concurrency_limit, included_monthly_tokens, storage_bytes_limit")
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (entitlementError) throw entitlementError;

    if (!isAdmin) {
      if (!entitlement || !ACTIVE_ENTITLEMENT_STATUSES.has(entitlement.status)) {
        return json(req, { error: "LEAH entitlement is not active" }, 403);
      }
      if (entitlement.valid_until && Date.parse(entitlement.valid_until) <= Date.now()) {
        return json(req, { error: "LEAH entitlement has expired" }, 403);
      }
    }

    const { data: providerBindings, error: providerBindingsError } = await admin
      .from("leah_workspace_provider_bindings")
      .select("provider, model, status, validation_status")
      .eq("workspace_id", workspaceId)
      .eq("status", "active")
      .order("provider");
    if (providerBindingsError) throw providerBindingsError;

    const providers = (providerBindings ?? [])
      .filter((binding) => binding.validation_status === "valid")
      .map((binding) => ({
        provider: binding.provider,
        model: binding.model,
        validation_status: binding.validation_status,
      }));

    const now = new Date().toISOString();
    const limits = {
      concurrency: entitlement?.concurrency_limit ?? null,
      included_monthly_tokens: entitlement?.included_monthly_tokens ?? null,
      storage_bytes: entitlement?.storage_bytes_limit ?? null,
    };

    if (mode === "handoff") {
      const { error: cleanupError } = await admin
        .from("leah_handoff_tickets")
        .delete()
        .eq("workspace_id", workspaceId)
        .eq("user_id", user.id)
        .lt("expires_at", now);
      if (cleanupError) throw cleanupError;

      const rawCode = randomSessionToken();
      const codeHash = await sha256Hex(rawCode);
      const expiresAt = new Date(Date.now() + HANDOFF_TTL_MS).toISOString();
      const { data: ticket, error: ticketError } = await admin
        .from("leah_handoff_tickets")
        .insert({
          workspace_id: workspaceId,
          user_id: user.id,
          code_hash: codeHash,
          expires_at: expiresAt,
        })
        .select("id, expires_at")
        .single();
      if (ticketError) throw ticketError;

      return json(req, {
        mode: "handoff",
        handoff_code: rawCode,
        handoff_id: ticket.id,
        workspace_id: workspaceId,
        role,
        expires_at: ticket.expires_at,
        limits,
        providers,
      });
    }

    const rawToken = randomSessionToken();
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    const { error: expiredCleanupError } = await admin
      .from("leah_access_sessions")
      .delete()
      .eq("workspace_id", workspaceId)
      .eq("user_id", user.id)
      .lt("expires_at", now);
    if (expiredCleanupError) throw expiredCleanupError;

    const { data: session, error: insertError } = await admin
      .from("leah_access_sessions")
      .insert({
        workspace_id: workspaceId,
        user_id: user.id,
        token_hash: tokenHash,
        expires_at: expiresAt,
      })
      .select("id, expires_at")
      .single();
    if (insertError) throw insertError;

    return json(req, {
      mode: "direct",
      session_token: rawToken,
      session_id: session.id,
      workspace_id: workspaceId,
      role,
      expires_at: session.expires_at,
      limits,
      providers,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    const status = message === "Not authenticated" ? 401 :
      message.includes("access denied") || message.includes("Workspace access") ? 403 :
      message.includes("required") || message.includes("Invalid") ? 400 : 500;
    return json(req, { error: publicError(message, status) }, status);
  }
});
