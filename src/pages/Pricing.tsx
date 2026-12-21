import { useEffect, useMemo, useState } from "react";
import { PayPalCheckoutButton } from "@/components/PayPalCheckoutButton";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { DashboardLayout } from "@/components/DashboardLayout";
import { PricingPlanCard } from "@/components/pricing/PricingPlanCard";
import { PricingComparison } from "@/components/pricing/PricingComparison";
import { PricingDurationSelector } from "@/components/pricing/PricingDurationSelector";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useFeatureGating } from "@/hooks/useFeatureGating";
import { useMonetizationCatalog, useEnterpriseLeadSubmission } from "@/hooks/useMonetizationCatalog";
import { useSubscription } from "@/hooks/useSubscription";
import { useConversionTracking } from "@/hooks/useConversionTracking";
import { getPackageVariant } from "@/lib/packagePricing";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/components/ui/sonner";
import { Building2, Heart, Loader2, Mail } from "lucide-react";
import { getPlanChangeIntent } from "@/components/pricing/pricing-utils";
import type { PackageVariant, PlanKey } from "@/types/monetization";
import { Seo } from "@/components/Seo";
import { isSqLang, variantLabel } from "@/lib/pricingSq";

const Pricing = () => {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? i18n.language;
  const sq = isSqLang(lang);
  const L = (sqText: string, enText: string) => (sq ? sqText : enText);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [enterpriseOpen, setEnterpriseOpen] = useState(false);
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [packageType, setPackageType] = useState<PackageVariant["type"]>("monthly");
  const [contactForm, setContactForm] = useState({
    name: "",
    email: "",
    companyName: "",
    phone: "",
    teamSize: "",
    message: "",
  });

  const { currentPlanKey } = useFeatureGating();
  const { stripeData, refetchStripe } = useSubscription();
  const { plans, plansByKey, planOrder, comparisonSections, donations, isLoading } = useMonetizationCatalog();
  const { track } = useConversionTracking();
  const enterpriseLead = useEnterpriseLeadSubmission();
  const currentPackageType = ((stripeData?.package_type as PackageVariant["type"] | undefined) ?? "monthly");
  const selectedVariant = getPackageVariant(packageType);

  useEffect(() => {
    track("plan_page_view", { source: "pricing" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const checkout = searchParams.get("checkout");
    if (!checkout) return;

    if (checkout === "success") {
      toast.success(L("Pagesa u krye me sukses.", "Checkout completed successfully."));
      track("trial_to_paid", { plan: searchParams.get("plan") });
      refetchStripe();
    } else if (checkout === "canceled") {
      toast.info(L("Pagesa u anulua.", "Checkout was canceled."));
    }

    const params = new URLSearchParams(searchParams);
    params.delete("checkout");
    params.delete("plan");
    params.delete("type");
    const cleaned = params.toString();
    navigate(cleaned ? `?${cleaned}` : "/pricing", { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const heroStats = useMemo(
    () => [
      `${plans.length} ${t("pricingPage.planCount").toLowerCase()}`,
      sq ? `${comparisonSections.length} seksione krahasimi` : `${comparisonSections.length} comparison sections`,
      sq
        ? `7 ditë provë + paketë ${variantLabel(selectedVariant.type, selectedVariant.label, lang).toLowerCase()}`
        : `7-day trial + ${selectedVariant.label.toLowerCase()} term`,
    ],
    [comparisonSections.length, plans.length, selectedVariant.label, selectedVariant.type, sq, lang, t],
  );

  const openBillingPortal = async () => {
    const { data, error } = await supabase.functions.invoke("customer-portal");
    if (error) throw error;
    if (data?.url) {
      window.open(data.url, "_blank", "noopener,noreferrer");
      return;
    }
    throw new Error("Billing portal unavailable");
  };

  const handlePlanAction = async (planKey: PlanKey) => {
    const intent = getPlanChangeIntent(currentPlanKey, planKey, planOrder);
    const isCurrentExactSelection = currentPlanKey === planKey && currentPackageType === packageType;

    if (isCurrentExactSelection) return;
    if (planKey === "enterprise") {
      setEnterpriseOpen(true);
      return;
    }

    track("upgrade_click", { plan: planKey, intent, packageType });
    // Keep plan selection and payment selection separate: the next screen owns
    // ALL/EUR/USD and the provider-specific availability checks.
    navigate(
      `/complete-payment?plan=${encodeURIComponent(planKey)}&packageType=${encodeURIComponent(packageType)}`,
    );
  };

  const handleDonation = async (donationType: "donation_once" | "donation_monthly") => {
    const donation = donations.find((item) => item.plan_key === donationType);
    setLoadingPlan(donationType);
    try {
      const { data, error } = await supabase.functions.invoke("create-paypal-order", {
        body: {
          amount: Number(donation?.monthly_price ?? 5),
          currency: "EUR",
          paymentType: "donation",
          planKey: donationType,
          description: `Pulse AI Donation (${donationType === "donation_monthly" ? "Monthly" : "One-time"})`,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (data?.approveUrl) {
        sessionStorage.setItem("paypal_order_id", data.orderId);
        sessionStorage.setItem("paypal_payment_type", "donation");
        window.location.href = data.approveUrl;
        return;
      }
      throw new Error("PayPal checkout URL missing");
    } catch (error: any) {
      toast.error(error.message || L("Dhurimi nuk nisi dot.", "Failed to start donation checkout"));
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleEnterpriseSubmit = async () => {
    if (!contactForm.email.trim()) {
      toast.error(L("Email-i është i detyrueshëm.", "Email is required."));
      return;
    }

    try {
      await enterpriseLead.mutateAsync(contactForm);
      setEnterpriseOpen(false);
      setContactForm({ name: "", email: "", companyName: "", phone: "", teamSize: "", message: "" });
    } catch {
      return;
    }
  };

  return (
    <DashboardLayout>
      <Seo
        title={t("pricingPage.seo.title")}
        description={t("pricingPage.seo.desc")}
      />
      <div className="space-y-8 pb-6">
        <section className="overflow-hidden rounded-[2rem] border border-border/60 bg-gradient-to-br from-background via-muted/20 to-primary/10">
          <div className="grid gap-8 px-6 py-10 md:px-10 lg:grid-cols-[1.2fr_0.8fr] lg:items-end lg:gap-12 lg:py-14">
            <div className="space-y-6">
              <div className="space-y-4">
                <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-foreground md:text-5xl">
                  {t("pricingPage.hero.title")}
                </h1>
                <p className="max-w-2xl text-base leading-7 text-muted-foreground md:text-lg">
                  {t("pricingPage.hero.subtitle")}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {heroStats.map((stat) => (
                  <Badge key={stat} variant="outline" className="rounded-full px-3 py-1 text-xs">
                    {stat}
                  </Badge>
                ))}
              </div>
            </div>

            <Card className="border-border/60 bg-card/85 shadow-xl backdrop-blur-sm">
              <CardContent className="space-y-5 p-6">
                <div className="space-y-2">
                  <p className="text-sm font-medium text-foreground">{L("Kohëzgjatja e paketës", "Commitment term")}</p>
                  <p className="text-xs text-muted-foreground">{L("Paketat më të gjata kursejnë 5%, 10% dhe 20%, me të njëjtat përfitime të planit.", "Longer terms unlock 5%, 10%, and 20% savings while keeping the same plan entitlements.")}</p>
                </div>

                <PricingDurationSelector value={packageType} onChange={setPackageType} />
                <p className="text-xs text-muted-foreground">
                  {L("Hapi tjetër: zgjidh paketën; më pas paguaj në € ose $, ose në lekë me transfertë bankare.", "Next step: choose a package; then pay in € or $, or in lek by bank transfer.")}
                </p>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-border/50 bg-muted/20 p-4">
                    <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{L("Plani aktual", "Current tier")}</p>
                    <p className="mt-2 text-lg font-semibold text-foreground">{plansByKey[currentPlanKey]?.name ?? currentPlanKey}</p>
                  </div>
                  <div className="rounded-2xl border border-border/50 bg-muted/20 p-4">
                    <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{L("Kohëzgjatja aktuale", "Current term")}</p>
                    <p className="mt-2 text-lg font-semibold text-foreground">{variantLabel(currentPackageType, getPackageVariant(currentPackageType).label, lang)}</p>
                  </div>
                  <div className="rounded-2xl border border-border/50 bg-muted/20 p-4">
                    <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{L("Gjendja", "Status")}</p>
                    <p className="mt-2 text-lg font-semibold text-foreground">{stripeData?.status_label ?? stripeData?.status ?? L("asnjë", "none")}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>

        <section className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {plans.map((plan) => (
            <PricingPlanCard
              key={plan.key}
              annual={false}
              currentPlanKey={currentPlanKey}
              currentPackageType={currentPackageType}
              loading={loadingPlan === plan.key}
              onSelect={handlePlanAction}
              continueToPayment
              packageType={packageType}
              plan={plan}
              planOrder={planOrder}
            />
          ))}
        </section>

        <section>
          <PricingComparison
            comparisonSections={comparisonSections}
            currentPlanKey={currentPlanKey}
            planOrder={planOrder}
            plansByKey={plansByKey}
          />
        </section>

        <section className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <Card className="border-border/60 bg-card/85">
            <CardContent className="flex h-full flex-col gap-5 p-6">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-foreground">
                  <Building2 className="h-5 w-5 text-primary" />
                  <h2 className="text-xl font-semibold">{L("Kërkesat Enterprise", "Enterprise pipeline")}</h2>
                </div>
                <p className="text-sm leading-6 text-muted-foreground">
                  {L("Kërkesat Enterprise ruhen, njoftojnë administratorët dhe shfaqen në panelin e administrimit për t'u ndjekur.", "Enterprise requests persist to the backend, notify admins, and surface inside the admin dashboard for follow-up.")}
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-border/50 p-4">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{L("Ruajtja", "Persistence")}</p>
                  <p className="mt-2 text-sm font-medium text-foreground">{L("Ruhen te kërkesat Enterprise", "Stored in enterprise leads")}</p>
                </div>
                <div className="rounded-2xl border border-border/50 p-4">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{L("Dukshmëria", "Visibility")}</p>
                  <p className="mt-2 text-sm font-medium text-foreground">{L("Paneli i administrimit + njoftime", "Admin panel + notifications")}</p>
                </div>
                <div className="rounded-2xl border border-border/50 p-4">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{L("Ndjekja", "Follow-up")}</p>
                  <p className="mt-2 text-sm font-medium text-foreground">{L("Regjistri i veprimeve krijohet vetvetiu", "Audit log created automatically")}</p>
                </div>
              </div>

              <Button className="w-full sm:w-fit" onClick={() => setEnterpriseOpen(true)}>
                <Mail className="mr-2 h-4 w-4" /> {L("Kontakto shitjet Enterprise", "Contact enterprise sales")}
              </Button>
            </CardContent>
          </Card>

          <Card className="border-primary/20 bg-gradient-to-br from-primary/5 via-card to-card">
            <CardContent className="flex h-full flex-col gap-5 p-6">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-foreground">
                  <Heart className="h-5 w-5 text-primary" />
                  <h2 className="text-xl font-semibold">{L("Mbështet produktin", "Support the product")}</h2>
                </div>
                <p className="text-sm leading-6 text-muted-foreground">
                  {L("Mbështetja e njëhershme ose e përsëritur është opsionale dhe nuk ndikon në përfitimet e planit.", "Optional one-time or recurring support checkout stays available without affecting plan entitlements.")}
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {donations.map((donation) => (
                  <Button
                    key={donation.id}
                    variant={donation.plan_key === "donation_monthly" ? "default" : "outline"}
                    disabled={loadingPlan === donation.plan_key}
                    onClick={() => handleDonation(donation.plan_key as "donation_once" | "donation_monthly")}
                  >
                    {loadingPlan === donation.plan_key ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Heart className="mr-2 h-4 w-4" />}
                    {sq && (donation.donation_label || donation.plan_label) === "Support"
                      ? "Mbështet"
                      : donation.donation_label || donation.plan_label}
                    {Number(donation.monthly_price) > 0 ? ` ($${Number(donation.monthly_price)})` : ""}
                  </Button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <PayPalCheckoutButton
                  amount={5}
                  currency="EUR"
                  paymentType="donation"
                  description="Pulse AI One-time Support"
                  label={L("Dhuro 500 ALL me PayPal", "Donate 500 ALL via PayPal")}
                  variant="outline"
                />
                <PayPalCheckoutButton
                  amount={10}
                  currency="EUR"
                  paymentType="donation"
                  description="Pulse AI Monthly Support"
                  label={L("Dhuro 1,000 ALL me PayPal", "Donate 1,000 ALL via PayPal")}
                  variant="outline"
                />
              </div>

            </CardContent>
          </Card>
        </section>

      </div>

      <Dialog open={enterpriseOpen} onOpenChange={setEnterpriseOpen}>
        <DialogContent aria-describedby="enterprise-dialog-desc">
          <DialogHeader>
            <DialogTitle>{L("Kërkesë për shitjet Enterprise", "Enterprise sales request")}</DialogTitle>
            <p id="enterprise-dialog-desc" className="text-sm text-muted-foreground">{L("Plotësoni të dhënat dhe do t'ju kontaktojmë për çmimin Enterprise.", "Fill in your details and we'll get back to you about enterprise pricing.")}</p>
          </DialogHeader>

          <div className="grid gap-3">
            <Input placeholder={L("Emri juaj", "Your name")} value={contactForm.name} onChange={(e) => setContactForm((prev) => ({ ...prev, name: e.target.value }))} />
            <Input placeholder={L("Email-i i punës", "Work email")} type="email" value={contactForm.email} onChange={(e) => setContactForm((prev) => ({ ...prev, email: e.target.value }))} />
            <Input placeholder={L("Kompania", "Company")} value={contactForm.companyName} onChange={(e) => setContactForm((prev) => ({ ...prev, companyName: e.target.value }))} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input placeholder={L("Telefoni", "Phone")} value={contactForm.phone} onChange={(e) => setContactForm((prev) => ({ ...prev, phone: e.target.value }))} />
              <Input placeholder={L("Madhësia e ekipit", "Team size")} value={contactForm.teamSize} onChange={(e) => setContactForm((prev) => ({ ...prev, teamSize: e.target.value }))} />
            </div>
            <Textarea placeholder={L("Na tregoni për nisjen, numrin e përdoruesve, rregulloret ose nevojat për mbështetje", "Tell us about rollout, seats, compliance, or support needs")} rows={5} value={contactForm.message} onChange={(e) => setContactForm((prev) => ({ ...prev, message: e.target.value }))} />
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setEnterpriseOpen(false)}>{L("Anulo", "Cancel")}</Button>
            <Button onClick={handleEnterpriseSubmit} disabled={enterpriseLead.isPending || isLoading}>
              {enterpriseLead.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {L("Dërgo kërkesën", "Send request")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
};

export default Pricing;
