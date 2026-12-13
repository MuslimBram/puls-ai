import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatCurrency, type SupportedCurrency } from "@/lib/currency";

/** Same package discounts and rounding as supabase/functions/create-paypal-order. */
export const PACKAGE_DISCOUNTS: Record<string, { months: number; discount: number }> = {
  monthly: { months: 1, discount: 0 },
  "3-month": { months: 3, discount: 5 },
  "6-month": { months: 6, discount: 10 },
  yearly: { months: 12, discount: 20 },
};

const roundMoney = (v: number) => Math.round(v * 100) / 100; // identical to the server

/** The exact amount the provider will charge, or null when no price exists in that currency. */
export function providerChargeAmount(monthly: number | null | undefined, packageType: string): number | null {
  const variant = PACKAGE_DISCOUNTS[packageType] ?? PACKAGE_DISCOUNTS.monthly;
  if (monthly == null || !Number.isFinite(Number(monthly)) || Number(monthly) <= 0) return null;
  return roundMoney(Number(monthly) * (1 - variant.discount / 100) * variant.months);
}

interface PaymentChargeNoticeProps {
  /** What the provider will charge, in its currency. null = not configured. */
  amount: number | null;
  currency: SupportedCurrency;
  /** Display label of the provider, e.g. "PayPal" or "Card (Stripe)". */
  provider: string;
  /** Optional reference price in Lek, shown as "≈". */
  referenceAll?: number | null;
}

/**
 * Shown BEFORE the pay button: exactly what will be charged, in which currency,
 * that Pulse AI adds no fee, and who may charge conversion fees.
 */
export function PaymentChargeNotice({ amount, currency, provider, referenceAll }: PaymentChargeNoticeProps) {
  const { i18n } = useTranslation();
  const sq = (i18n.resolvedLanguage ?? i18n.language ?? "").toLowerCase().startsWith("sq");
  const L = (a: string, b: string) => (sq ? a : b);

  if (amount === null) {
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive" data-testid="payment-charge-notice">
        {L(
          `Çmimi në ${currency} nuk është konfiguruar ende për këtë paketë, prandaj pagesa me ${provider} nuk mund të nisë.`,
          `No ${currency} price is configured for this package yet, so ${provider} payment cannot start.`,
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-4 text-sm" data-testid="payment-charge-notice">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-muted-foreground">{L(`Do të paguani me ${provider}`, `You will pay with ${provider}`)}</span>
        <span className="text-base font-semibold text-foreground">{formatCurrency(amount, currency)}</span>
      </div>
      {referenceAll != null && currency !== "ALL" && (
        <p className="text-xs text-muted-foreground">
          {L(
            `Çmimi në Lekë (${formatCurrency(referenceAll, "ALL")}) është vetëm për orientim; ${provider} tarifon në ${currency}.`,
            `The Lek price (${formatCurrency(referenceAll, "ALL")}) is for reference only; ${provider} charges in ${currency}.`,
          )}
        </p>
      )}
      <div className="flex gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <ul className="space-y-1">
          <li>{L("Pulse AI nuk shton asnjë tarifë mbi këtë shumë.", "Pulse AI adds no fee on top of this amount.")}</li>
          <li>
            {L(
              `Nëse karta ose llogaria juaj nuk është në ${currency}, ${provider} ose banka juaj mund të aplikojë tarifë konvertimi monedhe. ${provider} jua tregon këtë para konfirmimit.`,
              `If your card or account is not in ${currency}, ${provider} or your bank may charge a currency-conversion fee. ${provider} shows it before you confirm.`,
            )}
          </li>
          <li>
            {L(
              "Komisionet e partnerëve (referim/menaxhim) dalin nga pjesa e Pulse AI — ju nuk paguani asgjë shtesë.",
              "Partner commissions (referral/management) come out of Pulse AI's share — you pay nothing extra.",
            )}
          </li>
          <li>{L("Asnjë pagesë nuk nis pa konfirmimin tuaj te faqja e pagesës.", "No payment starts until you confirm on the payment page.")}</li>
        </ul>
      </div>
    </div>
  );
}
