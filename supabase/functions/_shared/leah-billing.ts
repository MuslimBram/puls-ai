/**
 * LEAH is sold separately from the Pulse AI plans. A Stripe subscription that
 * sells LEAH carries metadata.product = "leah"; the Stripe webhook routes those
 * events here instead of the Pulse plan logic, so a LEAH purchase never touches
 * the customer's Pulse subscription row.
 */

export type LeahLifecycle = {
  action: "activate" | "grace" | "cancel";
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
