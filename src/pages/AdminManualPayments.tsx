import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Check, Loader2, Receipt, X } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Payment = {
  id: string; reference_id: string; plan_key: string; package_type: string | null; payment_method: string;
  charged_amount: number; charged_currency: string; status: string; customer_note: string | null;
  rejection_reason: string | null; created_at: string; submitted_at: string | null; verified_at: string | null; user_id: string;
};

const STATUSES = ["submitted", "pending_payment", "paid", "rejected"] as const;
const db = () => supabase as unknown as SupabaseClient;
const when = (v: string | null) => (v ? new Date(v).toLocaleString() : "—");

/** Pagesat manuale (transfertë bankare etj.): owner-at dhe adminët i konfirmojnë ose i refuzojnë. */
export default function AdminManualPayments() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("submitted");
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const list = useQuery({
    queryKey: ["admin-manual-payments", status],
    queryFn: async () => {
      const { data, error } = await db().from("manual_payments")
        .select("id, reference_id, plan_key, package_type, payment_method, charged_amount, charged_currency, status, customer_note, rejection_reason, created_at, submitted_at, verified_at, user_id")
        .eq("status", status).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return (data ?? []) as Payment[];
    },
  });

  const verify = useMutation({
    mutationFn: async (v: { payment_id: string; approve: boolean; rejection_reason?: string }) => {
      const { data, error } = await supabase.functions.invoke("process-manual-payment", { body: { action: "admin_verify", ...v } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: (_d, v) => {
      toast({ title: v.approve ? t("manualPayments.approved") : t("manualPayments.rejected") });
      setRejecting(null); setReason("");
      qc.invalidateQueries({ queryKey: ["admin-manual-payments"] });
    },
    onError: (e: Error) => toast({ title: t("manualPayments.error"), description: e.message, variant: "destructive" }),
  });

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Receipt className="h-6 w-6 text-primary" />{t("manualPayments.title")}</h1>
          <p className="text-muted-foreground">{t("manualPayments.subtitle")}</p>
        </div>

        <Tabs value={status} onValueChange={(v) => setStatus(v as typeof status)}>
          <TabsList className="flex-wrap">
            {STATUSES.map((s) => <TabsTrigger key={s} value={s}>{t(`manualPayments.status.${s}`)}</TabsTrigger>)}
          </TabsList>
        </Tabs>

        {list.isLoading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : !list.data?.length ? (
          <p className="py-10 text-center text-muted-foreground">{t("manualPayments.empty")}</p>
        ) : (
          <div className="space-y-3">
            {list.data.map((p) => (
              <Card key={p.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-mono font-semibold">{p.reference_id}</p>
                      <p className="text-sm text-muted-foreground">{p.plan_key}{p.package_type ? ` · ${p.package_type}` : ""} · {p.payment_method}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-lg font-bold">{Number(p.charged_amount).toLocaleString()} {p.charged_currency}</p>
                      <Badge variant="secondary">{t(`manualPayments.status.${p.status}`, { defaultValue: p.status })}</Badge>
                    </div>
                  </div>
                  <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                    <span>{t("manualPayments.created")}: {when(p.created_at)}</span>
                    <span>{t("manualPayments.submittedAt")}: {when(p.submitted_at)}</span>
                    {p.verified_at && <span>{t("manualPayments.verifiedAt")}: {when(p.verified_at)}</span>}
                    <span className="font-mono">{t("manualPayments.customer")}: {p.user_id.slice(0, 8)}…</span>
                  </div>
                  {p.customer_note && <p className="rounded bg-muted p-2 text-sm">{p.customer_note}</p>}
                  {p.rejection_reason && <p className="text-sm text-destructive">{t("manualPayments.reason")}: {p.rejection_reason}</p>}

                  {p.status === "submitted" && (
                    rejecting === p.id ? (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("manualPayments.reasonPlaceholder")} />
                        <Button variant="destructive" disabled={!reason.trim() || verify.isPending}
                          onClick={() => verify.mutate({ payment_id: p.id, approve: false, rejection_reason: reason.trim() })}>
                          {t("manualPayments.confirmReject")}
                        </Button>
                        <Button variant="ghost" onClick={() => { setRejecting(null); setReason(""); }}>{t("common.cancel")}</Button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <Button disabled={verify.isPending} onClick={() => {
                          if (window.confirm(t("manualPayments.approveConfirm", { ref: p.reference_id }))) verify.mutate({ payment_id: p.id, approve: true });
                        }}>
                          {verify.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                          {t("manualPayments.approve")}
                        </Button>
                        <Button variant="outline" onClick={() => setRejecting(p.id)}><X className="mr-2 h-4 w-4" />{t("manualPayments.reject")}</Button>
                      </div>
                    )
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">{t("manualPayments.footer")}</p>
      </div>
    </DashboardLayout>
  );
}
