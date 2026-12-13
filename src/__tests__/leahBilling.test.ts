import { describe, expect, it } from "vitest";
import {
  isLeahMetadata,
  leahLifecycleFromSubscription,
  leahWorkspaceId,
} from "../../supabase/functions/_shared/leah-billing";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const sec = (ms: number) => Math.floor(ms / 1000);
const DAY = 86_400_000;

describe("LEAH billing lifecycle", () => {
  it("recognises only LEAH subscriptions", () => {
    expect(isLeahMetadata({ product: "leah" })).toBe(true);
    expect(isLeahMetadata({ plan_key: "standard" })).toBe(false);
    expect(isLeahMetadata(null)).toBe(false);
  });

  it("accepts only a valid workspace id", () => {
    expect(leahWorkspaceId({ workspace_id: "3f1c2a9e-7b1d-4c55-9e31-0a5b7c9d1e22" })).toBe("3f1c2a9e-7b1d-4c55-9e31-0a5b7c9d1e22");
    expect(leahWorkspaceId({ workspace_id: "not-a-uuid" })).toBeNull();
    expect(leahWorkspaceId({})).toBeNull();
  });

  it("activates an active subscription until the period end", () => {
    const end = sec(NOW + 30 * DAY);
    expect(leahLifecycleFromSubscription({ status: "active", current_period_end: end }, NOW))
      .toEqual({ action: "activate", validUntil: new Date(end * 1000).toISOString() });
  });

  it("reads the period end from the subscription item in newer Stripe versions", () => {
    const end = sec(NOW + 30 * DAY);
    const result = leahLifecycleFromSubscription({ status: "active", items: { data: [{ current_period_end: end }] } }, NOW);
    expect(result?.action).toBe("activate");
  });

  it("uses the trial end while trialing", () => {
    const trialEnd = sec(NOW + 7 * DAY);
    expect(leahLifecycleFromSubscription({ status: "trialing", trial_end: trialEnd, current_period_end: sec(NOW + 30 * DAY) }, NOW)?.validUntil)
      .toBe(new Date(trialEnd * 1000).toISOString());
  });

  it("does not activate with a period end in the past", () => {
    expect(leahLifecycleFromSubscription({ status: "active", current_period_end: sec(NOW - DAY) }, NOW)).toBeNull();
  });

  it("gives a seven day grace period when payment fails", () => {
    expect(leahLifecycleFromSubscription({ status: "past_due" }, NOW))
      .toEqual({ action: "grace", validUntil: new Date(NOW + 7 * DAY).toISOString() });
  });

  it("cancels ended subscriptions and ignores incomplete or paused ones", () => {
    for (const status of ["canceled", "unpaid", "incomplete_expired"]) {
      expect(leahLifecycleFromSubscription({ status }, NOW)).toEqual({ action: "cancel", validUntil: null });
    }
    for (const status of ["incomplete", "paused"]) {
      expect(leahLifecycleFromSubscription({ status }, NOW)).toBeNull();
    }
  });
});

import { leahLifecycleFromPayPal, leahPayPalCustomId, parseLeahPayPalCustomId } from "../../supabase/functions/_shared/leah-billing";

describe("LEAH PayPal lifecycle", () => {
  const WS = "3f1c2a9e-7b1d-4c55-9e31-0a5b7c9d1e22";
  const next = new Date(NOW + 30 * DAY).toISOString();

  it("round-trips the custom id and rejects foreign ones", () => {
    expect(parseLeahPayPalCustomId(leahPayPalCustomId(WS, "leah_start"))).toEqual({ workspaceId: WS, planKey: "leah_start" });
    expect(parseLeahPayPalCustomId("order-123")).toBeNull();
    expect(parseLeahPayPalCustomId("leah:not-a-uuid:start")).toBeNull();
    expect(parseLeahPayPalCustomId(undefined)).toBeNull();
  });

  it("activates until the next billing time plus two days of buffer", () => {
    const r = leahLifecycleFromPayPal("BILLING.SUBSCRIPTION.ACTIVATED", { status: "ACTIVE", billing_info: { next_billing_time: next } }, NOW);
    expect(r).toEqual({ action: "activate", validUntil: new Date(NOW + 32 * DAY).toISOString() });
    expect(leahLifecycleFromPayPal("PAYMENT.SALE.COMPLETED", { status: "ACTIVE", billing_info: { next_billing_time: next } }, NOW)?.action).toBe("activate");
  });

  it("does not activate a subscription that is not active", () => {
    expect(leahLifecycleFromPayPal("BILLING.SUBSCRIPTION.ACTIVATED", { status: "APPROVAL_PENDING", billing_info: { next_billing_time: next } }, NOW)).toBeNull();
    expect(leahLifecycleFromPayPal("PAYMENT.SALE.COMPLETED", { status: "ACTIVE" }, NOW)).toBeNull();
  });

  it("gives grace on a failed payment, suspends, and ends only on expiry", () => {
    expect(leahLifecycleFromPayPal("BILLING.SUBSCRIPTION.PAYMENT.FAILED", {}, NOW))
      .toEqual({ action: "grace", validUntil: new Date(NOW + 7 * DAY).toISOString() });
    expect(leahLifecycleFromPayPal("BILLING.SUBSCRIPTION.SUSPENDED", {}, NOW)).toEqual({ action: "suspend", validUntil: null });
    expect(leahLifecycleFromPayPal("BILLING.SUBSCRIPTION.EXPIRED", {}, NOW)).toEqual({ action: "cancel", validUntil: null });
  });

  it("keeps access after a user cancels until the paid period ends", () => {
    expect(leahLifecycleFromPayPal("BILLING.SUBSCRIPTION.CANCELLED", { status: "CANCELLED" }, NOW)).toBeNull();
  });
});

describe("LEAH PayPal refunds", () => {
  it("ends access on a refunded or reversed subscription payment", () => {
    for (const t of ["PAYMENT.SALE.REFUNDED", "PAYMENT.SALE.REVERSED"]) {
      expect(leahLifecycleFromPayPal(t, {}, NOW)).toEqual({ action: "refund", validUntil: null });
    }
  });
});
