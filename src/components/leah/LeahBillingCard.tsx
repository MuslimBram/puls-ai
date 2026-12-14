import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { useTr } from "@/lib/uiSq";

type Plan = {
  plan_key: string;
  name: string;
  description: string | null;
  concurrency_limit: number;
  included_monthly_tokens: number;
  storage_bytes_limit: number;
  included_monthly_deploys: number;
  ai_funding_mode: "byok" | "managed" | "hybrid";
  points_per_month: number;
  monthly_price_all: number | null;
  monthly_price_eur: number | null;
  monthly_price_usd: number | null;
};
type Entitlement = { status: string; valid_until: string | null; can_manage: boolean } | null;

const FUNDING_LABEL: Record<Plan["ai_funding_mode"], string> = {
  byok: "AI with your own key (you pay the provider yourself)",
  managed: "AI included by Pulse",
  hybrid: "AI included, or with your own key",
};

const formatBytes = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(bytes % 1024 ** 3 ? 1 : 0)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;

async function functionError(error: unknown, fallback: string): Promise<string> {
  const response = (error as { context?: Response } | null)?.context;
  if (response) {
    try {
      const body = (await response.clone().json()) as { error?: string };
      if (body.error) return body.error;
    } catch { /* use the fallback */ }
  }
  return error instanceof Error ? error.message : fallback;
}

/** Shown when a workspace has no active LEAH entitlement. LEAH is bought separately from the Pulse AI plans. */
export function LeahBillingCard({ workspaceId, reason }: { workspaceId: string; reason?: string | null }) {
  const tr = useTr();
  const fill = (key: string, vars: Record<string, string | number>) => tr(key).replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name]));
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [entitlement, setEntitlement] = useState<Entitlement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const waitingForPayPal = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("billing") === "success";

  const load = useCallback(async () => {
    const { data, error } = await supabase.functions.invoke<{ plans: Plan[]; entitlement: Entitlement }>("leah-session", {
      body: { workspace_id: workspaceId, action: "billing.plans" },
    });
    if (error) {
      toast.error(await functionError(error, tr("Could not load the LEAH plans")));
      setPlans([]);
      return;
    }
    setPlans(data?.plans ?? []);
    setEntitlement(data?.entitlement ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  // After PayPal returns the customer, the subscription is confirmed by a webhook a few seconds later.
  useEffect(() => {
    if (!waitingForPayPal) return;
    let tries = 0;
    const timer = window.setInterval(async () => {
      tries += 1;
      const { data } = await supabase.functions.invoke<{ entitlement: Entitlement }>("leah-session", {
        body: { workspace_id: workspaceId, action: "billing.plans" },
      });
      if (data?.entitlement?.status === "active" || data?.entitlement?.status === "trial") {
        window.clearInterval(timer);
        window.location.replace("/leah");
      } else if (tries >= 20) {
        window.clearInterval(timer);
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [waitingForPayPal, workspaceId]);

  const go = async (action: "billing.checkout" | "billing.portal", planKey?: string) => {
    setBusy(planKey ?? action);
    try {
      const { data, error } = await supabase.functions.invoke<{ url?: string; error?: string }>("leah-session", {
        body: { workspace_id: workspaceId, action, ...(planKey ? { plan_key: planKey } : {}) },
      });
      if (error) throw new Error(await functionError(error, tr("The payment page could not be opened")));
      if (!data?.url) throw new Error(data?.error || tr("The payment page could not be opened"));
      window.location.href = data.url;
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : tr("The payment page could not be opened"));
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tr("LEAH is not active for this business")}</CardTitle>
        <CardDescription>
          {reason?.includes("expired") ? `${tr("The LEAH subscription has expired.")} ` : ""}
          {tr("LEAH is bought separately from the Pulse AI plans. Choose a plan and pay with PayPal.")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {waitingForPayPal && (
          <p className="flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> {tr("Waiting for PayPal to confirm the payment. This takes a few seconds.")}
          </p>
        )}
        {plans === null && <Loader2 className="h-4 w-4 animate-spin" />}
        {plans?.length === 0 && <p className="text-sm text-muted-foreground">{tr("LEAH is not on sale yet. Contact us for access.")}</p>}
        {plans?.map((plan) => (
          <div key={plan.plan_key} className="flex flex-col gap-2 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="font-medium">{plan.name}</div>
              {plan.monthly_price_all !== null && (
                <div className="text-sm">
                  <span className="font-semibold">{plan.monthly_price_all.toLocaleString("sq-AL")} {tr("lek/month")}</span>
                  {plan.monthly_price_eur !== null && (
                    <span className="text-muted-foreground"> · {fill("billed {amount} € per month through PayPal", { amount: plan.monthly_price_eur.toFixed(2) })}</span>
                  )}
                </div>
              )}
              {plan.description && <p className="text-sm text-muted-foreground">{plan.description}</p>}
              <p className="text-xs text-muted-foreground">
                {plan.points_per_month > 0 ? `${fill("{n} points per month", { n: plan.points_per_month.toLocaleString() })} · ` : ""}{fill("{n} jobs at the same time", { n: plan.concurrency_limit })}
                {plan.included_monthly_tokens > 0 ? ` · ${fill("{n} tokens per month", { n: plan.included_monthly_tokens.toLocaleString() })}` : ""}
                {plan.storage_bytes_limit > 0 ? ` · ${fill("{n} of storage", { n: formatBytes(plan.storage_bytes_limit) })}` : ""}
                {plan.included_monthly_deploys > 0 ? ` · ${fill("{n} deploys per month", { n: plan.included_monthly_deploys })}` : ""}
                {` · ${tr(FUNDING_LABEL[plan.ai_funding_mode])}`}
              </p>
            </div>
            <Button disabled={busy !== null} onClick={() => void go("billing.checkout", plan.plan_key)}>
              {busy === plan.plan_key ? <Loader2 className="h-4 w-4 animate-spin" /> : tr("Pay with PayPal")}
            </Button>
          </div>
        ))}
        {entitlement?.can_manage && (
          <Button variant="outline" disabled={busy !== null} onClick={() => void go("billing.portal")}>
            {tr("Manage subscription")}
          </Button>
        )}
        <p className="text-xs text-muted-foreground">
          {tr("The base price is in lek; PayPal bills the amount shown in euro, at the Pulse AI plan rate. We charge no other fees.")}
          {" "}{tr("If you connect a third-party AI or plugin, you pay the provider yourself; it is not charged to Pulse AI.")}
        </p>
      </CardContent>
    </Card>
  );
}
