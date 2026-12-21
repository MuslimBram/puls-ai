import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Info } from "lucide-react";
import { PackageCostNote } from "@/components/PackageCostNote";
import type { UsageLimits } from "@/lib/packageCosts";

/** Kushtet e anulimit dhe rimbursimit, para pagesës. Komisionet i tregojnë PaymentChargeNotice / FeeDisclosure. */
export function PaymentTermsNote({ limits, planName }: { limits?: UsageLimits; planName?: string } = {}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3 rounded-lg border bg-muted/40 p-4 text-sm">
      <p className="flex items-center gap-2 font-medium text-foreground">
        <Info className="h-4 w-4 text-primary" /> {t("paymentTerms.title")}
      </p>
      <div className="space-y-2 text-muted-foreground">
        <p><span className="font-medium text-foreground">{t("paymentTerms.usageTitle")}</span> {t("paymentTerms.usageBody")}</p>
        {limits && <PackageCostNote limits={limits} planName={planName} />}
        <p><span className="font-medium text-foreground">{t("paymentTerms.cancelTitle")}</span> {t("paymentTerms.cancelBody")}</p>
        <p><span className="font-medium text-foreground">{t("paymentTerms.refundTitle")}</span> {t("paymentTerms.refundBody")}</p>
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <Link to="/refund" className="text-primary underline">{t("paymentTerms.refundLink")}</Link>
        <Link to="/terms-and-payments" className="text-primary underline">{t("paymentTerms.termsLink")}</Link>
      </p>
    </div>
  );
}
