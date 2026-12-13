import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";

type Plan = {
  plan_key: string;
  name: string;
  description: string | null;
  concurrency_limit: number;
  included_monthly_tokens: number;
  storage_bytes_limit: number;
  included_monthly_deploys: number;
  ai_funding_mode: "byok" | "managed" | "hybrid";
};
type Entitlement = { status: string; valid_until: string | null; can_manage: boolean } | null;

const FUNDING_LABEL: Record<Plan["ai_funding_mode"], string> = {
  byok: "AI me çelësin tënd (e paguan vetë te ofruesi)",
  managed: "AI e përfshirë nga Pulse",
  hybrid: "AI e përfshirë, ose me çelësin tënd",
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
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [entitlement, setEntitlement] = useState<Entitlement>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.functions.invoke<{ plans: Plan[]; entitlement: Entitlement }>("leah-session", {
      body: { workspace_id: workspaceId, action: "billing.plans" },
    });
    if (error) {
      toast.error(await functionError(error, "Nuk u ngarkuan paketat e LEAH"));
      setPlans([]);
      return;
    }
    setPlans(data?.plans ?? []);
    setEntitlement(data?.entitlement ?? null);
  }, [workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const go = async (action: "billing.checkout" | "billing.portal", planKey?: string) => {
    setBusy(planKey ?? action);
    try {
      const { data, error } = await supabase.functions.invoke<{ url?: string; error?: string }>("leah-session", {
        body: { workspace_id: workspaceId, action, ...(planKey ? { plan_key: planKey } : {}) },
      });
      if (error) throw new Error(await functionError(error, "Pagesa nuk u hap"));
      if (!data?.url) throw new Error(data?.error || "Pagesa nuk u hap");
      window.location.href = data.url;
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Pagesa nuk u hap");
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>LEAH nuk është aktive për këtë biznes</CardTitle>
        <CardDescription>
          {reason?.includes("expired") ? "Abonimi i LEAH ka mbaruar. " : ""}
          LEAH blihet veçmas nga paketat e Pulse AI. Zgjidh një paketë dhe paguaj me kartë.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {plans === null && <Loader2 className="h-4 w-4 animate-spin" />}
        {plans?.length === 0 && <p className="text-sm text-muted-foreground">LEAH nuk është ende në shitje. Na kontakto për akses.</p>}
        {plans?.map((plan) => (
          <div key={plan.plan_key} className="flex flex-col gap-2 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="font-medium">{plan.name}</div>
              {plan.description && <p className="text-sm text-muted-foreground">{plan.description}</p>}
              <p className="text-xs text-muted-foreground">
                {plan.concurrency_limit} punë njëkohësisht
                {plan.included_monthly_tokens > 0 ? ` · ${plan.included_monthly_tokens.toLocaleString()} tokena në muaj` : ""}
                {plan.storage_bytes_limit > 0 ? ` · ${formatBytes(plan.storage_bytes_limit)} ruajtje` : ""}
                {plan.included_monthly_deploys > 0 ? ` · ${plan.included_monthly_deploys} deploy në muaj` : ""}
                {` · ${FUNDING_LABEL[plan.ai_funding_mode]}`}
              </p>
            </div>
            <Button disabled={busy !== null} onClick={() => void go("billing.checkout", plan.plan_key)}>
              {busy === plan.plan_key ? <Loader2 className="h-4 w-4 animate-spin" /> : "Bli"}
            </Button>
          </div>
        ))}
        {entitlement?.can_manage && (
          <Button variant="outline" disabled={busy !== null} onClick={() => void go("billing.portal")}>
            Menaxho abonimin
          </Button>
        )}
        <p className="text-xs text-muted-foreground">
          Nëse lidh AI ose plugin të palës së tretë, e paguan vetë te ofruesi; nuk ngarkohet te Pulse AI.
        </p>
      </CardContent>
    </Card>
  );
}
