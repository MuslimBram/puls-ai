import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { PackageVariant, PlanKey } from "@/types/monetization";
import { ArrowDown, ArrowUp, Check, Crown, Loader2, Sparkles, Landmark, CreditCard } from "lucide-react";
import {
  formatCommitmentLabel,
  formatPackageBadge,
  getDiscountedMonthlyPrice,
  getPackageSavings,
  getPackageTotalPrice,
} from "@/lib/packagePricing";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import {
  formatLimitValue,
  getPlanActionLabel,
  getPlanChangeIntent,
  type MonetizationPlan,
} from "./pricing-utils";
import { PayPalCheckoutButton } from "@/components/PayPalCheckoutButton";
import { PaymentChargeNotice, providerChargeAmount } from "@/components/PaymentChargeNotice";
import { formatCurrency } from "@/lib/currency";
import { ManualPaymentFlow } from "@/components/ManualPaymentFlow";
import { PaymentTermsNote } from "@/components/PaymentTermsNote";
import { useTranslation } from "react-i18next";
import { isSqLang, variantLabel } from "@/lib/pricingSq";

interface PricingPlanCardProps {
  annual: boolean;
  currentPlanKey: PlanKey;
  currentPackageType?: PackageVariant["type"];
  loading: boolean;
  onSelect: (planKey: PlanKey) => void;
  packageType: PackageVariant["type"];
  plan: MonetizationPlan;
  planOrder: PlanKey[];
  /** When true, delegate to the page-level currency/payment flow. */
  continueToPayment?: boolean;
}

export const PricingPlanCard = ({
  annual: _annual,
  currentPlanKey,
  currentPackageType,
  loading,
  onSelect,
  packageType,
  plan,
  planOrder,
  continueToPayment = false,
}: PricingPlanCardProps) => {
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"manual" | "paypal">("manual");
  const { i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? i18n.language;
  const sq = isSqLang(lang);
  const L = (sqText: string, enText: string) => (sq ? sqText : enText);
  const intent = getPlanChangeIntent(currentPlanKey, plan.key, planOrder);
  const isCurrentSelection = currentPlanKey === plan.key && currentPackageType === packageType;
  const isSamePlanDifferentTerm = currentPlanKey === plan.key && !isCurrentSelection;
  const actionLabel = isCurrentSelection
    ? L("Kohëzgjatja aktuale", "Current term")
    : isSamePlanDifferentTerm
      ? L("Zgjidh kohëzgjatjen", "Select term")
      : getPlanActionLabel(intent, plan.cta, sq);

  const { fromALL } = useDisplayCurrency();
  const ratio = (v: number) => (plan.monthlyPrice ? v / plan.monthlyPrice : 0);
  const ex = plan.monthlyPriceByCurrency;
  // Çmimi në monedhën e zgjedhur: i saktë kur ekziston, me të njëjtën zbritje si në Lek.
  const formatALL = (v: number) => fromALL(v, ex ? {
    EUR: ex.EUR != null ? Math.round(ex.EUR * ratio(v) * 100) / 100 : null,
    USD: ex.USD != null ? Math.round(ex.USD * ratio(v) * 100) / 100 : null,
  } : undefined);
  const displayPrice = getDiscountedMonthlyPrice(plan.monthlyPrice, packageType);
  const totalPrice = getPackageTotalPrice(plan.monthlyPrice, packageType);
  // Exactly what PayPal will charge (server recomputes the same amount in EUR).
  const paypalEurAmount = providerChargeAmount(plan.monthlyPriceByCurrency?.EUR, packageType);
  const savings = getPackageSavings(plan.monthlyPrice, packageType);
  const commitmentLabel = variantLabel(packageType, formatCommitmentLabel(packageType), lang);
  const enPackageBadge = formatPackageBadge(packageType);
  const packageBadge = enPackageBadge && sq ? enPackageBadge.replace("Save", "Kurse") : enPackageBadge;
  const badgeText = plan.badgeLabel || (plan.highlighted ? L("E rekomanduar", "Recommended") : null);

  const handleSelect = () => {
    if (plan.key === "enterprise" || continueToPayment) {
      onSelect(plan.key);
      return;
    }
    setPaymentMethod("manual");
    setCheckoutOpen(true);
  };

  return (
    <>
      <Card
        className={cn(
          "relative flex h-full flex-col overflow-hidden border-border/70 bg-card/80 backdrop-blur-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-xl",
          plan.highlighted && "border-primary shadow-lg shadow-primary/10 ring-1 ring-primary/20",
          isCurrentSelection && "border-primary/60 ring-1 ring-primary/25",
        )}
      >
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary/0 via-primary to-primary/0" />
        {badgeText ? (
          <div className="absolute right-4 top-4">
            <Badge variant={plan.highlighted ? "default" : "secondary"} className="gap-1">
              {plan.highlighted ? <Crown className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />}
              {badgeText}
            </Badge>
          </div>
        ) : null}

        <CardHeader className="space-y-4 pb-4">
          <div className="space-y-2 pr-16">
            <CardTitle className="text-xl text-foreground">{plan.name}</CardTitle>
            <CardDescription className="min-h-[3rem] text-sm leading-6">{plan.description}</CardDescription>
          </div>

          <div className="space-y-2">
            {plan.key === "enterprise" ? (
              <div className="space-y-1">
                <p className="text-4xl font-semibold tracking-tight text-foreground">{L("Me porosi", "Custom")}</p>
                <p className="text-sm text-muted-foreground">{L("Çmim, nisje dhe vënie në punë sipas nevojave tuaja", "Tailored pricing, onboarding, and rollout")}</p>
              </div>
            ) : (
              <>
                <div className="flex items-end gap-2">
                  <span className="text-4xl font-semibold tracking-tight text-foreground">{formatALL(displayPrice)}</span>
                  <span className="pb-1 text-sm text-muted-foreground">{L("/muaj", "/mo")}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{commitmentLabel}</Badge>
                  {packageBadge ? <Badge variant="secondary">{packageBadge}</Badge> : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  {sq
                    ? `7 ditë provë, pastaj ${formatALL(totalPrice)} gjithsej për paketën ${commitmentLabel.toLowerCase()}`
                    : `7-day trial, then ${formatALL(totalPrice)} total billed for ${commitmentLabel.toLowerCase()}`}
                </p>
                {savings > 0 ? <p className="text-xs font-medium text-primary">{sq ? `Kurseni ${formatALL(savings)} me këtë kohëzgjatje` : `You save ${formatALL(savings)} on this term`}</p> : null}
              </>
            )}
          </div>
        </CardHeader>

        <CardContent className="flex flex-1 flex-col gap-5">
          <div className="grid gap-2 text-sm text-foreground/90">
            <div className="flex items-center gap-2"><Check className="h-4 w-4 shrink-0 text-primary" /><span>{formatLimitValue(plan.limits.channels, L("kanale", "channels"), sq)}</span></div>
            <div className="flex items-center gap-2"><Check className="h-4 w-4 shrink-0 text-primary" /><span>{formatLimitValue(plan.limits.aiRepliesPerDay, L("përgjigje AI / ditë", "AI replies / day"), sq)}</span></div>
            <div className="flex items-center gap-2"><Check className="h-4 w-4 shrink-0 text-primary" /><span>{formatLimitValue(plan.limits.teamMembers, L("anëtarë ekipi", "team members"), sq)}</span></div>
            <div className="flex items-center gap-2"><Check className="h-4 w-4 shrink-0 text-primary" /><span>{formatLimitValue(plan.limits.imagesPerMonth, L("imazhe / ditë", "images / day"), sq)}</span></div>
            <div className="flex items-center gap-2"><Check className="h-4 w-4 shrink-0 text-primary" /><span>{plan.limits.videoMaxSeconds === -1 ? L("Video pa kufi / ditë", "Unlimited video / day") : `${Math.floor(plan.limits.videoMaxSeconds / 60)}${L(" min video / ditë", "min video / day")}`}</span></div>
          </div>

          <div className="rounded-xl border border-border/70 bg-muted/30 p-3 text-xs text-muted-foreground">
            <p><span className="font-medium text-foreground">{L("Mbështetja:", "Support:")}</span> {plan.support}</p>
            <p className="mt-1">{L("Kufijtë ditorë rinisen çdo 24 orë · nuk mblidhen", "Daily quotas reset every 24h · no accumulation")}</p>
            <p className="mt-1">{L(
              "Një pjesë e çmimit mbulon kostot që Pulse AI u paguan çdo muaj ofruesve (AI, imazhe, video, mesazhe) për përdorimin e kësaj pakete. Këto kosto shpenzohen pas blerjes dhe nuk kthehen.",
              "Part of the price covers the costs Pulse AI pays providers each month (AI, images, video, messages) for this package's usage. These costs are spent after purchase and are not refunded.",
            )}</p>
          </div>

          <Button
            className="mt-auto w-full"
            variant={plan.highlighted || intent === "upgrade" || isSamePlanDifferentTerm ? "default" : "outline"}
            disabled={loading || isCurrentSelection}
            onClick={handleSelect}
          >
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {!loading && intent === "upgrade" && !isSamePlanDifferentTerm ? <ArrowUp className="mr-2 h-4 w-4" /> : null}
            {!loading && intent === "downgrade" ? <ArrowDown className="mr-2 h-4 w-4" /> : null}
            {actionLabel}
          </Button>
        </CardContent>
      </Card>

      {plan.key !== "enterprise" ? (
        <Dialog open={checkoutOpen} onOpenChange={setCheckoutOpen}>
          <DialogContent
            className="max-w-lg data-[state=open]:slide-in-from-right-1/2 data-[state=closed]:slide-out-to-right-1/2"
            aria-describedby="payment-dialog-description"
          >
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2"><CreditCard className="h-5 w-5 text-primary" />{L("Zgjidh mënyrën e pagesës", "Choose payment method")}</DialogTitle>
              <DialogDescription id="payment-dialog-description">
                {plan.name} · {commitmentLabel} · {formatALL(totalPrice)} {L("gjithsej pas 7 ditëve provë.", "total after the 7-day trial.")}
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => setPaymentMethod("manual")} className={cn("rounded-xl border p-4 text-left transition-colors", paymentMethod === "manual" ? "border-primary bg-primary/5" : "border-border hover:border-primary/40")}>
                <div className="flex items-center gap-2 font-medium"><Landmark className="h-4 w-4 text-primary" />{L("Bankë / Payoneer", "Bank / Payoneer")}</div>
                <p className="mt-1 text-xs text-muted-foreground">{L("Zgjidh një transfertë bankare ose Payoneer të disponueshme për monedhën tënde.", "Choose an available bank transfer or Payoneer method for your currency.")}</p>
              </button>
              <button type="button" onClick={() => setPaymentMethod("paypal")} className={cn("rounded-xl border p-4 text-left transition-colors", paymentMethod === "paypal" ? "border-primary bg-primary/5" : "border-border hover:border-primary/40")}>
                <div className="flex items-center gap-2 font-medium"><CreditCard className="h-4 w-4 text-primary" />PayPal</div>
                <p className="mt-1 text-xs text-muted-foreground">{L("Vazhdo me pagesën me PayPal.", "Continue through the existing PayPal checkout.")}</p>
              </button>
            </div>

            {paymentMethod === "manual" ? (
              <ManualPaymentFlow
                planKey={plan.key}
                planName={plan.name}
                packageType={packageType}
                chargedCurrency="ALL"
                chargedAmount={totalPrice}
                onSuccess={() => setCheckoutOpen(false)}
              />
            ) : (
              <div className="space-y-3">
                <PaymentChargeNotice
                  amount={paypalEurAmount}
                  currency="EUR"
                  provider="PayPal"
                  referenceAll={totalPrice}
                />
                {paypalEurAmount !== null && <PayPalCheckoutButton
                  amount={totalPrice}
                  currency="EUR"
                  paymentType="one_time"
                  planKey={plan.key}
                  description={`Pulse AI - ${plan.name} (${commitmentLabel})`}
                  label={L(`Paguaj ${formatCurrency(paypalEurAmount, "EUR")} me PayPal`, `Pay ${formatCurrency(paypalEurAmount, "EUR")} with PayPal`)}
                  className="w-full"
                />}
              </div>
            )}
            <PaymentTermsNote />
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
};
