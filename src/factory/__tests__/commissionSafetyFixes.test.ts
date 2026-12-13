import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const migration = read("supabase/migrations/20261210120000_commission_safety_fixes.sql");
const webhook = read("supabase/functions/stripe-webhook/index.ts");
const adminUi = read("src/components/AdminCommissionManager.tsx");
const paypal = read("supabase/functions/create-paypal-order/index.ts");
const twilioInbound = read("supabase/functions/twilio-inbound-call/index.ts");

const fnBody = (sql: string, name: string) => {
  const start = sql.indexOf(`function public.${name}(`);
  return sql.slice(start, sql.indexOf("$$;", start));
};

describe("admin approval cannot credit twice", () => {
  it("the admin screen calls atomic RPCs instead of writing wallets from the browser", () => {
    expect(adminUi).toContain('"admin_approve_partner_commission"');
    expect(adminUi).toContain('"admin_cancel_partner_commission"');
    expect(adminUi).toContain('"admin_approve_payout"');
    expect(adminUi).not.toMatch(/from\("partner_wallets"\)\s*\.update/);
    expect(adminUi).not.toContain('update({ commission_status: "approved" })');
  });

  it("approval is admin + MFA only, locks the row and only moves a pending commission", () => {
    const body = fnBody(migration, "admin_approve_partner_commission");
    expect(body).toContain("has_role(auth.uid(), 'admin')");
    expect(body).toContain("public.is_aal2()");
    expect(body).toContain("for update");
    expect(body).toContain("c.commission_status <> 'pending'");
    expect(body).toContain("'commission_credit'");
  });
});

describe("payout approval cannot debit twice", () => {
  it("only a requested payout is approved, with a locked balance check", () => {
    const body = fnBody(migration, "admin_approve_payout");
    expect(body).toContain("p.payout_status <> 'requested'");
    expect(body).toContain("for update");
    expect(body).toContain("insufficient_balance");
    expect(body).toContain("public.is_aal2()");
  });
});

describe("refunds and chargebacks reverse commissions", () => {
  it("reversal never deletes history and claws back paid commissions with a negative transaction", () => {
    const body = fnBody(migration, "reverse_partner_commission");
    expect(body).toContain("'commission_reversal', -v_amount");
    expect(body).toContain("already_reversed");
    expect(migration).not.toMatch(/delete\s+from\s+public\.partner_/i);
  });

  it("partial refunds are pro rata; chargebacks reverse in full", () => {
    const body = fnBody(migration, "reverse_commissions_for_invoice");
    expect(body).toContain("_refunded_amount) / _paid_amount");
    expect(body).toContain("_reason <> 'refund'");
  });

  it("internal reversal functions are not callable by browsers", () => {
    expect(migration).toContain("revoke all on function public.reverse_commissions_for_invoice(uuid, text, numeric, numeric, text) from public, anon, authenticated;");
    expect(migration).toContain("grant execute on function public.reverse_commissions_for_invoice(uuid, text, numeric, numeric, text) to service_role;");
  });

  it("the Stripe webhook reverses by invoice on refunds and disputes", () => {
    expect(webhook).toContain('case "charge.dispute.created"');
    expect(webhook).toContain('reverseInvoiceCommissions(charge, "refund")');
    expect(webhook).toContain('reverseInvoiceCommissions(charge, "chargeback")');
    expect(webhook).toContain('rpc("reverse_commissions_for_invoice"');
  });

  it("referral commissions are tied to the invoice and use the amount actually paid", () => {
    expect(webhook).toContain("invoice.id, (invoice.amount_paid || 0) / 100,");
  });
});

describe("duplicate Stripe invoices", () => {
  it("a re-delivered invoice is not recorded twice", () => {
    const check = webhook.indexOf('.eq("stripe_invoice_id", invoice.id)');
    const insert = webhook.indexOf('await supabase.from("billing_history").insert({');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(insert);
    expect(migration).toContain("billing_history_stripe_invoice_unique");
  });
});

describe("other money and call fixes", () => {
  it("PayPal yearly discount is 20%, the same as Stripe checkout", () => {
    expect(paypal).toContain('{ type: "yearly", months: 12, discount: 20 }');
  });

  it("a Twilio IVR redirect plays the target node instead of skipping it", () => {
    expect(twilioInbound).toContain("return buildIvrNodeTwiml(currentNode, nodes, edges, inboundUrl, statusCallbackUrl);");
  });
});

describe("generate-commissions can run at all", () => {
  it("does not call .catch on a Supabase builder (it threw and returned 500)", () => {
    const gen = read("supabase/functions/generate-commissions/index.ts");
    expect(gen).not.toMatch(/\.rpc\([^)]*\)\.catch\(/);
    expect(gen).toContain('const { error: syncErr } = await supabase.rpc("sync_referral_statuses");');
  });
});
