import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Navigate, useLocation } from "react-router-dom";
import { Require2FASetup } from "@/components/Require2FASetup";
import { useSecurityPresence } from "@/hooks/useSecurityPresence";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { AlertTriangle, CreditCard, Lock, X } from "lucide-react";
import { addDays, addMonths, differenceInDays } from "date-fns";
import MemberAccessNotice from "@/components/MemberAccessNotice";
import { memberPageInfo } from "@/lib/memberPages";
import { useTr } from "@/lib/uiSq";
import { useTranslation } from "react-i18next";

export const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { user, loading } = useAuth();
  const location = useLocation();
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const tr = useTr();
  const { i18n } = useTranslation();
  const locale = i18n.language?.startsWith("sq") ? "sq-AL" : i18n.language || "en";

  const { data: subscription, isLoading: subLoading } = useQuery({
    queryKey: ["subscription-payment-status", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subscriptions")
        .select("payment_status, trial_end, created_at, package_end_at")
        .eq("user_id", user!.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!user,
    staleTime: 30000,
  });

  const { data: userRoles, isLoading: rolesLoading } = useQuery({
    queryKey: ["user-roles-bypass", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", user!.id);
      if (error) throw error;
      return (data || []).map((r) => r.role as string);
    },
    enabled: !!user,
    staleTime: 300000,
  });

  useSecurityPresence(!!user && !loading);

  if (loading || subLoading || rolesLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!user) {
    // Vizitori pa llogari: i shpjegohet çfarë ka faqja dhe pse duhet hyrje.
    if (memberPageInfo(location.pathname)) return <MemberAccessNotice />;
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }

  // Only the Owner (super_admin) bypasses billing. Admins follow the package
  // the Owner gives them; they keep the Admin Panel for their platform duties.
  const isOwner = userRoles?.includes("super_admin") ?? false;
  const isPlatformAdmin = isOwner || (userRoles?.includes("admin") ?? false);
  const path = location.pathname;
  // Pages that stay open without a package: paying, Lidhjet and Hook Studio (free), earnings, security.
  const alwaysOpen =
    ["/complete-payment", "/subscription", "/pricing", "/session-security", "/partner"].includes(path) ||
    path.startsWith("/lidhjet") ||
    path.startsWith("/hook-studio") ||
    path.startsWith("/seo-pulse") ||
    (isPlatformAdmin && path.startsWith("/admin"));

  let accessEnded = false;
  let deletionDate: Date | null = null;

  if (!isOwner && subscription) {
    const now = new Date();
    const status = subscription.payment_status;
    const trialEnd = subscription.trial_end
      ? new Date(subscription.trial_end)
      : subscription.created_at ? addDays(new Date(subscription.created_at), 7) : null;
    const packageEnd = subscription.package_end_at ? new Date(subscription.package_end_at) : null;
    const isPaid = status === "paid";
    const isGiftActive = status === "gift" && (!packageEnd || packageEnd > now);
    const isTrialActive = status === "trial" && !!trialEnd && trialEnd > now;

    if (!isPaid && !isGiftActive && !isTrialActive) {
      accessEnded = true;
      const endedAt = [trialEnd, packageEnd].filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0] ?? now;
      deletionDate = addMonths(endedAt!, 3);
    }
  }

  if (accessEnded && !alwaysOpen) {
    return (
      <Require2FASetup>
        <div className="flex min-h-screen items-center justify-center bg-background p-6">
          <div className="max-w-md space-y-4 rounded-xl border border-border bg-card p-6 text-center">
            <Lock className="mx-auto h-10 w-10 text-primary" />
            <h1 className="text-xl font-semibold text-foreground">{tr("Your free trial has ended")}</h1>
            <p className="text-sm text-muted-foreground">
              {tr("The 7 free days are over. Choose a package to keep using Pulse AI. Your account and links are kept until")}{" "}
              <strong>{deletionDate ? deletionDate.toLocaleDateString(locale) : "—"}</strong>{tr("; after that they are deleted from Pulse AI.")}
            </p>
            <div className="flex flex-col gap-2">
              <Button onClick={() => (window.location.href = "/complete-payment")}>
                <CreditCard className="mr-2 h-4 w-4" /> {tr("Choose a package")}
              </Button>
              <Button variant="outline" onClick={() => (window.location.href = "/lidhjet")}>
                {tr("Lidhjet (free)")}
              </Button>
              <Button variant="outline" onClick={() => (window.location.href = "/hook-studio")}>
                {tr("Hook Studio (free)")}
              </Button>
              <Button variant="outline" onClick={() => (window.location.href = "/seo-pulse")}>
                {tr("SEO Pulse (free)")}
              </Button>
            </div>
          </div>
        </div>
      </Require2FASetup>
    );
  }

  const showBanner = accessEnded && path !== "/complete-payment";
  const daysUntilDeletion = deletionDate ? Math.max(differenceInDays(deletionDate, new Date()), 0) : 0;

  return (
    <Require2FASetup>
      <>
        {showBanner && !bannerDismissed && (
          <div className="sticky top-0 z-50 w-full bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800 px-4 py-2.5">
            <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm text-amber-800 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  <strong>{tr("Your free trial has ended.")}</strong>{" "}
                  {daysUntilDeletion > 0
                    ? `${tr("The account is deleted automatically in")} ${daysUntilDeletion} ${tr("days unless you choose a package.")}`
                    : tr("The account can be deleted at any moment.")}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  className="h-7 text-xs bg-amber-600 hover:bg-amber-700 text-white"
                  onClick={() => window.location.href = "/complete-payment"}
                >
                  <CreditCard className="h-3.5 w-3.5 mr-1" />
                  {tr("Choose Plan")}
                </Button>
                <button
                  onClick={() => setBannerDismissed(true)}
                  className="text-amber-600 hover:text-amber-800 p-1 rounded"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        )}
        {children}
      </>
    </Require2FASetup>
  );
};
