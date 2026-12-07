import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown, Gift, Infinity as InfinityIcon, RotateCcw } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { usePricingSettings } from "@/hooks/usePricingSettings";
import { useTr } from "@/lib/uiSq";

type Sub = Record<string, any>;
type Profile = { user_id?: string | null; full_name?: string | null; email?: string | null };

/** "No limit" is sent to owner_grant_package as days = -1 (no end date). */
const NO_LIMIT = "-1";

/**
 * Subscriptions with the Owner's control: give any account a package for a
 * set number of days or with no limit, or stop it. Admins only see the state.
 */
export const AdminOwnerPackages = ({
  subscriptions, profiles, isOwner, onResetUsage,
}: { subscriptions: Sub[]; profiles: Profile[]; isOwner: boolean; onResetUsage: (userId: string) => void }) => {
  const qc = useQueryClient();
  const tr = useTr();
  const { i18n } = useTranslation();
  const locale = i18n.language?.startsWith("sq") ? "sq-AL" : i18n.language || "en";
  const fmtDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString(locale) : "—");
  const limitText = (n: unknown) => (Number(n) === -1 ? "∞" : String(n ?? "—"));

  /** Access state the app enforces (same rule as ProtectedRoute). */
  const accessOf = (s: Sub) => {
    const now = Date.now();
    const trialEnd = s.trial_end ? Date.parse(s.trial_end) : s.created_at ? Date.parse(s.created_at) + 7 * 864e5 : 0;
    const pkgEnd = s.package_end_at ? Date.parse(s.package_end_at) : null;
    if (s.payment_status === "paid") return { label: tr("Paid"), tone: "default" as const };
    if (s.payment_status === "gift" && pkgEnd === null) return { label: tr("Owner package · no limit"), tone: "default" as const };
    if (s.payment_status === "gift" && pkgEnd !== null && pkgEnd > now) return { label: `${tr("Owner package until")} ${fmtDate(s.package_end_at)}`, tone: "default" as const };
    if (s.payment_status === "trial" && trialEnd > now) return { label: `${tr("Trial until")} ${fmtDate(new Date(trialEnd).toISOString())}`, tone: "secondary" as const };
    return { label: tr("No access"), tone: "outline" as const };
  };

  const { plans } = usePricingSettings();
  const planKeys = useMemo(() => (plans ?? []).map((p: any) => ({ key: p.plan_key, label: p.plan_label || p.plan_key })), [plans]);
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    profiles.forEach((p) => p.user_id && m.set(p.user_id, p.full_name || p.email || p.user_id));
    return m;
  }, [profiles]);
  const [draft, setDraft] = useState<Record<string, { plan: string; days: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (userId: string, plan: string, days: number) => {
    setBusy(userId);
    const { error } = await supabase.rpc("owner_grant_package" as any, { p_user_id: userId, p_plan: plan, p_days: days });
    setBusy(null);
    if (error) return toast.error(error.message);
    toast.success(
      days === 0 ? tr("Package stopped")
        : days === -1 ? `${tr("Package activated with no limit")}: ${plan}`
        : `${tr("Package activated")}: ${plan} · ${days} ${tr("days")}`,
    );
    qc.invalidateQueries({ queryKey: ["admin-subscriptions"] });
    qc.invalidateQueries({ queryKey: ["admin-audit-logs"] });
  };

  if (subscriptions.length === 0) {
    return <Card><CardContent className="py-6 text-center text-sm text-muted-foreground">{tr("No subscriptions")}</CardContent></Card>;
  }

  return (
    <Card>
      <CardContent className="space-y-2 pt-4">
        {!isOwner && <p className="text-xs text-muted-foreground">{tr("Only the Owner can give or stop packages.")}</p>}
        {subscriptions.map((s) => {
          const access = accessOf(s);
          const d = draft[s.user_id] ?? { plan: s.plan && s.plan !== "free" ? s.plan : (planKeys[0]?.key ?? "standard"), days: "30" };
          const noLimit = d.days === NO_LIMIT;
          const days = Number(d.days);
          const validDays = noLimit || (Number.isInteger(days) && days >= 1 && days <= 3650);
          return (
            <Collapsible key={s.id}>
              <div className="rounded-lg border border-border">
                <CollapsibleTrigger className="group flex w-full items-center gap-2 p-3 text-left">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{nameOf.get(s.user_id) ?? s.user_id}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Badge>{s.plan}</Badge>
                      <Badge variant={access.tone}>{access.label}</Badge>
                    </div>
                  </div>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="space-y-3 border-t border-border p-3 text-xs">
                    <dl className="grid gap-2 sm:grid-cols-3">
                      <div><dt className="text-muted-foreground">{tr("Payment status")}</dt><dd className="text-foreground">{s.payment_status}</dd></div>
                      <div><dt className="text-muted-foreground">{tr("Package ends")}</dt><dd className="text-foreground">{s.payment_status === "gift" && !s.package_end_at ? tr("No limit") : fmtDate(s.package_end_at)}</dd></div>
                      <div><dt className="text-muted-foreground">{tr("Usage")}</dt><dd className="text-foreground">{s.leads_used ?? 0}/{limitText(s.leads_limit)} {tr("leads")} · {s.ai_replies_today ?? 0} {tr("AI today")}</dd></div>
                    </dl>
                    {isOwner && (
                      <div className="flex flex-wrap items-end gap-2">
                        <div>
                          <p className="mb-1 text-muted-foreground">{tr("Package")}</p>
                          <Select value={d.plan} onValueChange={(plan) => setDraft({ ...draft, [s.user_id]: { ...d, plan } })}>
                            <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {planKeys.map((p) => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <p className="mb-1 text-muted-foreground">{tr("Days")}</p>
                          <Input className="h-8 w-20 text-xs" type="number" min={1} max={3650} disabled={noLimit}
                            value={noLimit ? "" : d.days} placeholder={noLimit ? "∞" : undefined}
                            onChange={(e) => setDraft({ ...draft, [s.user_id]: { ...d, days: e.target.value } })} />
                        </div>
                        {[7, 30, 90, 365].map((n) => (
                          <Button key={n} size="sm" variant={d.days === String(n) ? "secondary" : "outline"} className="h-8"
                            onClick={() => setDraft({ ...draft, [s.user_id]: { ...d, days: String(n) } })}>{n}</Button>
                        ))}
                        <Button size="sm" variant={noLimit ? "secondary" : "outline"} className="h-8"
                          onClick={() => setDraft({ ...draft, [s.user_id]: { ...d, days: noLimit ? "30" : NO_LIMIT } })}>
                          <InfinityIcon className="mr-1 h-3.5 w-3.5" /> {tr("No limit")}
                        </Button>
                        <Button size="sm" className="h-8" disabled={busy === s.user_id || !validDays}
                          onClick={() => run(s.user_id, d.plan, noLimit ? -1 : days)}>
                          <Gift className="mr-1 h-3.5 w-3.5" /> {tr("Activate")}
                        </Button>
                        {s.payment_status === "gift" && (
                          <Button size="sm" variant="outline" className="h-8" disabled={busy === s.user_id}
                            onClick={() => window.confirm(tr("Stop this package now?")) && run(s.user_id, s.plan, 0)}>
                            {tr("Stop")}
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" className="h-8" aria-label={tr("Reset usage")}
                          onClick={() => onResetUsage(s.user_id)}>
                          <RotateCcw className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                </CollapsibleContent>
              </div>
            </Collapsible>
          );
        })}
      </CardContent>
    </Card>
  );
};
