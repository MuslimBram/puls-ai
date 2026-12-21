import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Landmark, Loader2, Lock } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

type Details = { bank_name?: string; iban?: string; swift?: string; note?: string };
type Row = { id: string; is_enabled: boolean; account_name: string | null; account_details: Details | null };

const METHOD = "bank_transfer_ALL";
const db = () => supabase as unknown as SupabaseClient;

/** Udhëzimet që sheh klienti pas zgjedhjes së transfertës bankare në lekë (shqip + anglisht). */
function buildInstructions(holder: string, d: Details): string {
  const sq = [
    "Transfertë bankare në lekë (ALL)",
    `Banka: ${d.bank_name}`,
    `Mbajtësi i llogarisë: ${holder}`,
    `IBAN: ${d.iban}`,
    d.swift ? `SWIFT/BIC: ${d.swift}` : "",
    "Te përshkrimi i pagesës shkruani numrin e referencës që shfaqet këtu.",
    d.note ?? "",
  ];
  const en = [
    "Bank transfer in Albanian lek (ALL)",
    `Bank: ${d.bank_name}`,
    `Account holder: ${holder}`,
    `IBAN: ${d.iban}`,
    d.swift ? `SWIFT/BIC: ${d.swift}` : "",
    "Put the reference number shown here in the payment description.",
  ];
  return [...sq.filter(Boolean), "", ...en.filter(Boolean)].join("\n");
}

export default function AdminPaymentMethods() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [form, setForm] = useState({ bank_name: "", holder: "", iban: "", swift: "", note: "", enabled: false });

  const row = useQuery({
    queryKey: ["admin-payment-method", METHOD],
    queryFn: async () => {
      const { data, error } = await db().from("payment_method_config")
        .select("id, is_enabled, account_name, account_details").eq("method_type", METHOD).maybeSingle();
      if (error) throw error;
      return data as Row | null;
    },
  });

  useEffect(() => {
    const r = row.data;
    if (!r) return;
    const d = r.account_details ?? {};
    setForm({
      bank_name: d.bank_name ?? "", holder: r.account_name ?? "", iban: d.iban ?? "",
      swift: d.swift ?? "", note: d.note ?? "", enabled: r.is_enabled,
    });
  }, [row.data]);

  const complete = !!(form.bank_name.trim() && form.holder.trim() && form.iban.trim());

  const save = useMutation({
    mutationFn: async () => {
      if (!row.data) throw new Error("missing_row");
      const details: Details = {
        bank_name: form.bank_name.trim(),
        iban: form.iban.replace(/\s+/g, " ").trim().toUpperCase(),
        swift: form.swift.trim().toUpperCase(),
        note: form.note.trim(),
      };
      const { error } = await db().from("payment_method_config").update({
        account_name: form.holder.trim(),
        account_details: details,
        instructions: buildInstructions(form.holder.trim(), details),
        is_enabled: form.enabled && complete,
        receiving_currency: "ALL",
        updated_at: new Date().toISOString(),
        updated_by: user?.id ?? null,
      }).eq("id", row.data.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast({ title: t("adminPayments.saved") });
      qc.invalidateQueries({ queryKey: ["admin-payment-method", METHOD] });
      qc.invalidateQueries({ queryKey: ["lek-bank-transfer-enabled"] });
    },
    onError: () => toast({ title: t("adminPayments.error"), variant: "destructive" }),
  });

  const field = (key: keyof typeof form, label: string, placeholder = "") => (
    <div className="space-y-1">
      <Label htmlFor={key}>{label}</Label>
      <Input id={key} value={form[key] as string} placeholder={placeholder} autoComplete="off"
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
    </div>
  );

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-2xl space-y-6">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Landmark className="h-6 w-6 text-primary" /> {t("adminPayments.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("adminPayments.subtitle")}</p>
        </div>

        <Card>
          <CardHeader><CardTitle className="text-base">{t("adminPayments.lekTitle")}</CardTitle></CardHeader>
          <CardContent className="space-y-4 text-sm">
            {row.isLoading ? (
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            ) : !row.data ? (
              <p className="text-red-600">{t("adminPayments.missing")}</p>
            ) : (
              <>
                <p className="text-muted-foreground">{t("adminPayments.lekHint")}</p>
                {field("bank_name", t("adminPayments.bank"), "p.sh. Raiffeisen Bank")}
                {field("holder", t("adminPayments.holder"))}
                {field("iban", "IBAN", "AL..")}
                {field("swift", t("adminPayments.swift"))}
                <div className="space-y-1">
                  <Label htmlFor="note">{t("adminPayments.note")}</Label>
                  <Textarea id="note" rows={2} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
                </div>
                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <p className="font-medium">{t("adminPayments.enable")}</p>
                    <p className="text-xs text-muted-foreground">{complete ? t("adminPayments.enableHint") : t("adminPayments.needFields")}</p>
                  </div>
                  <Switch checked={form.enabled && complete} disabled={!complete}
                    onCheckedChange={(v) => setForm((f) => ({ ...f, enabled: v }))} />
                </div>
                {complete && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">{t("adminPayments.preview")}</p>
                    <pre className="whitespace-pre-wrap rounded-md border bg-muted/40 p-3 text-xs">
                      {buildInstructions(form.holder.trim(), { bank_name: form.bank_name.trim(), iban: form.iban.trim().toUpperCase(), swift: form.swift.trim().toUpperCase(), note: form.note.trim() })}
                    </pre>
                  </div>
                )}
                <Button onClick={() => save.mutate()} disabled={save.isPending}>
                  {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  {t("adminPayments.save")}
                </Button>
              </>
            )}
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {t("adminPayments.privacy")}
            </p>
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
