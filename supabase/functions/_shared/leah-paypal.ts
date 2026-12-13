import { getPayPalSandboxMode } from "./paypal-config.ts";
import { leahPayPalCustomId, type PayPalSubscriptionLike } from "./leah-billing.ts";

const base = () => (getPayPalSandboxMode() ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com");

export async function paypalToken(): Promise<string> {
  const id = Deno.env.get("PAYPAL_CLIENT_ID");
  const secret = Deno.env.get("PAYPAL_CLIENT_SECRET");
  if (!id || !secret) throw new Error("paypal_unavailable");
  const res = await fetch(`${base()}/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${id}:${secret}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) throw new Error("paypal_unavailable");
  const data = await res.json() as { access_token?: string };
  if (!data.access_token) throw new Error("paypal_unavailable");
  return data.access_token;
}

async function paypalFetch<T>(token: string, method: string, path: string, body?: unknown, requestId?: string): Promise<T> {
  const res = await fetch(`${base()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(requestId ? { "PayPal-Request-Id": requestId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    console.error("[LEAH-PAYPAL] request failed", method, path, res.status);
    throw new Error("Payment provider rejected the request");
  }
  return await res.json() as T;
}

export type LeahPayPalPlan = {
  plan_key: string;
  name: string;
  monthly_price_eur: number;
  paypal_plan_id: string | null;
  paypal_plan_price_eur: number | null;
};

/**
 * Returns a PayPal billing plan whose price equals the catalog euro price. PayPal plans cannot
 * change price, so a changed catalog price creates a new plan. Returns the id and whether it is new.
 */
export async function ensurePayPalPlan(token: string, plan: LeahPayPalPlan): Promise<{ planId: string; created: boolean }> {
  const price = plan.monthly_price_eur.toFixed(2);
  if (plan.paypal_plan_id && plan.paypal_plan_price_eur !== null && plan.paypal_plan_price_eur.toFixed(2) === price) {
    return { planId: plan.paypal_plan_id, created: false };
  }
  const key = `leah-${plan.plan_key}-${price}`;
  const product = await paypalFetch<{ id: string }>(token, "POST", "/v1/catalogs/products", {
    name: `LEAH ${plan.name}`.slice(0, 127),
    type: "SERVICE",
    category: "SOFTWARE",
  }, `${key}-product`);
  const created = await paypalFetch<{ id: string }>(token, "POST", "/v1/billing/plans", {
    product_id: product.id,
    name: `LEAH ${plan.name} (${price} EUR/muaj)`.slice(0, 127),
    status: "ACTIVE",
    billing_cycles: [{
      frequency: { interval_unit: "MONTH", interval_count: 1 },
      tenure_type: "REGULAR",
      sequence: 1,
      total_cycles: 0,
      pricing_scheme: { fixed_price: { value: price, currency_code: "EUR" } },
    }],
    payment_preferences: {
      auto_bill_outstanding: true,
      setup_fee_failure_action: "CANCEL",
      payment_failure_threshold: 2,
    },
  }, `${key}-plan`);
  return { planId: created.id, created: true };
}

export async function createPayPalSubscription(
  token: string,
  args: { planId: string; workspaceId: string; planKey: string; email?: string | null; returnUrl: string; cancelUrl: string },
): Promise<string> {
  const sub = await paypalFetch<{ id: string; links?: Array<{ rel: string; href: string }> }>(token, "POST", "/v1/billing/subscriptions", {
    plan_id: args.planId,
    custom_id: leahPayPalCustomId(args.workspaceId, args.planKey),
    ...(args.email ? { subscriber: { email_address: args.email } } : {}),
    application_context: {
      brand_name: "Pulse AI",
      user_action: "SUBSCRIBE_NOW",
      shipping_preference: "NO_SHIPPING",
      return_url: args.returnUrl,
      cancel_url: args.cancelUrl,
    },
  });
  const approve = sub.links?.find((l) => l.rel === "approve")?.href;
  if (!approve || !approve.startsWith("https://")) throw new Error("Payment provider returned no approval link");
  return approve;
}

export async function getPayPalSubscription(token: string, subscriptionId: string): Promise<PayPalSubscriptionLike> {
  if (!/^I-[A-Za-z0-9]+$/.test(subscriptionId)) throw new Error("Invalid PayPal subscription id");
  return await paypalFetch<PayPalSubscriptionLike>(token, "GET", `/v1/billing/subscriptions/${subscriptionId}`);
}

/** A subscription payment ("sale") knows which subscription it belongs to. */
export async function getPayPalSaleSubscriptionId(token: string, saleId: string): Promise<string | null> {
  if (!/^[A-Za-z0-9]+$/.test(saleId)) throw new Error("Invalid PayPal sale id");
  const sale = await paypalFetch<{ billing_agreement_id?: string | null }>(token, "GET", `/v1/payments/sale/${saleId}`);
  return typeof sale.billing_agreement_id === "string" ? sale.billing_agreement_id : null;
}
