/**
 * LEAH is sold separately from the Pulse AI plans. A Stripe subscription that
 * sells LEAH carries metadata.product = "leah"; the Stripe webhook routes those
 * events here instead of the Pulse plan logic, so a LEAH purchase never touches
 * the customer's Pulse subscription row.
 */

export type LeahLifecycle = {
  action: "activate" | "grace" | "suspend" | "cancel" | "refund";
  validUntil: string | null;
};

export type LeahSubscriptionLike = {
  status?: string | null;
  trial_end?: number | null;
  current_period_end?: number | null;
  items?: { data?: Array<{ current_period_end?: number | null }> } | null;
};

export const LEAH_GRACE_DAYS = 7;

export function isLeahMetadata(metadata: unknown): boolean {
  return Boolean(metadata) && typeof metadata === "object" &&
    (metadata as Record<string, unknown>).product === "leah";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function leahWorkspaceId(metadata: unknown): string | null {
  const value = (metadata as Record<string, unknown> | null | undefined)?.workspace_id;
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

/**
 * Maps a Stripe subscription to the LEAH billing lifecycle. Returns null when the
 * status must not change the entitlement (incomplete, paused, or a period end
 * that is not in the future, which the database refuses).
 */
export function leahLifecycleFromSubscription(sub: LeahSubscriptionLike, nowMs: number): LeahLifecycle | null {
  const status = sub.status ?? "";
  // Stripe moved the period end onto the subscription items in newer API versions.
  const periodEnd = sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end ?? null;

  if (status === "active" || status === "trialing") {
    const end = status === "trialing" && sub.trial_end ? sub.trial_end : periodEnd;
    if (!end || end * 1000 <= nowMs) return null;
    return { action: "activate", validUntil: iso(end) };
  }
  if (status === "past_due") {
    return { action: "grace", validUntil: new Date(nowMs + LEAH_GRACE_DAYS * 86_400_000).toISOString() };
  }
  if (status === "canceled" || status === "unpaid" || status === "incomplete_expired") {
    return { action: "cancel", validUntil: null };
  }
  return null;
}

// ── PayPal ────────────────────────────────────────────────────────────────────
// A LEAH PayPal subscription carries custom_id = "leah:<workspace uuid>:<plan_key>".

export type PayPalSubscriptionLike = {
  id?: string | null;
  status?: string | null;
  custom_id?: string | null;
  billing_info?: { next_billing_time?: string | null } | null;
};

export const PAYPAL_RENEWAL_BUFFER_MS = 2 * 86_400_000;

export function leahPayPalCustomId(workspaceId: string, planKey: string): string {
  return `leah:${workspaceId}:${planKey}`;
}

export function parseLeahPayPalCustomId(customId: unknown): { workspaceId: string; planKey: string } | null {
  if (typeof customId !== "string") return null;
  const m = /^leah:([0-9a-f-]{36}):([a-z0-9_]{2,40})$/i.exec(customId);
  if (!m || !UUID_RE.test(m[1])) return null;
  return { workspaceId: m[1], planKey: m[2] };
}

/**
 * Maps a PayPal subscription event to the LEAH billing lifecycle. Returns null when
 * the event must not change the entitlement. A user who cancels keeps access until the
 * end of the period already paid, so CANCELLED changes nothing; EXPIRED ends access.
 */
export function leahLifecycleFromPayPal(
  eventType: string,
  sub: PayPalSubscriptionLike,
  nowMs: number,
): LeahLifecycle | null {
  switch (eventType) {
    case "BILLING.SUBSCRIPTION.ACTIVATED":
    case "BILLING.SUBSCRIPTION.RE-ACTIVATED":
    case "PAYMENT.SALE.COMPLETED": {
      if (sub.status !== "ACTIVE") return null;
      const next = Date.parse(sub.billing_info?.next_billing_time ?? "");
      if (!Number.isFinite(next)) return null;
      const validUntil = next + PAYPAL_RENEWAL_BUFFER_MS;
      return validUntil > nowMs ? { action: "activate", validUntil: new Date(validUntil).toISOString() } : null;
    }
    case "BILLING.SUBSCRIPTION.PAYMENT.FAILED":
      return { action: "grace", validUntil: new Date(nowMs + LEAH_GRACE_DAYS * 86_400_000).toISOString() };
    case "BILLING.SUBSCRIPTION.SUSPENDED":
      return { action: "suspend", validUntil: null };
    case "BILLING.SUBSCRIPTION.EXPIRED":
      return { action: "cancel", validUntil: null };
    case "PAYMENT.SALE.REFUNDED":
    case "PAYMENT.SALE.REVERSED":
      return { action: "refund", validUntil: null };
    default:
      return null;
  }
}
