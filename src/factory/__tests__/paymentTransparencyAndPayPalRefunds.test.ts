import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PACKAGE_DISCOUNTS, providerChargeAmount } from "@/components/PaymentChargeNotice";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const createOrder = read("supabase/functions/create-paypal-order/index.ts");
const paypalWebhook = read("supabase/functions/paypal-webhook/index.ts");
const planCard = read("src/components/pricing/PricingPlanCard.tsx");
const checkout = read("src/pages/CompletePayment.tsx");

describe("the visitor sees the exact amount before paying", () => {
  it("uses the same package discounts as the PayPal server", () => {
    for (const [type, v] of Object.entries(PACKAGE_DISCOUNTS)) {
      expect(createOrder).toContain(`{ type: "${type}", months: ${v.months}, discount: ${v.discount} }`);
    }
  });

  it("computes the same euro amount as the server (round once at the end)", () => {
    expect(providerChargeAmount(112.5, "monthly")).toBe(112.5);
    expect(providerChargeAmount(112.5, "3-month")).toBe(320.63); // 112.5 × 0.95 × 3 = 320.625
    expect(providerChargeAmount(112.5, "yearly")).toBe(1080);
    expect(providerChargeAmount(null, "monthly")).toBeNull();
    expect(providerChargeAmount(0, "monthly")).toBeNull();
  });

  it("the pricing dialog shows the notice and the euro amount on the PayPal button", () => {
    expect(planCard).toContain("<PaymentChargeNotice");
    expect(planCard).toContain("providerChargeAmount(plan.monthlyPriceByCurrency?.EUR, packageType)");
    expect(planCard).toContain('formatCurrency(paypalEurAmount, "EUR")');
  });

  it("the checkout page labels the charge in the currency actually charged", () => {
    expect(checkout).toContain("<PaymentChargeNotice");
    expect(checkout).not.toContain("formatCurrency(totalPrice, paymentCurrency)");
    expect(checkout).toContain("chargeCurrency)} with");
  });
});

describe("PayPal refunds and reversals reverse partner commissions", () => {
  it("calls the commission reversal for the PayPal payment reference", () => {
    expect(paypalWebhook).toContain('rpc("reverse_commissions_for_invoice"');
    expect(paypalWebhook).toContain("const invoiceRef = `paypal_${captureId}`;");
    expect(paypalWebhook).toContain('eventType === "PAYMENT.CAPTURE.REVERSED" ? "chargeback" : "refund"');
  });

  it("no longer calls .catch on a Supabase query builder in the refund path", () => {
    const refund = paypalWebhook.slice(paypalWebhook.indexOf("async function handlePayPalRefund"), paypalWebhook.indexOf("async function handlePayPalFailedPayment"));
    expect(refund).not.toContain(".catch(");
  });
});
