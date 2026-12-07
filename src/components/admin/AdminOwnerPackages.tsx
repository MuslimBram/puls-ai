import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown, Gift, RotateCcw } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { usePricingSettings } from "@/hooks/usePricingSettings";

type Sub = Record<string, any>;
type Profile = { user_id?: string | null; full_name?: string | null; email?: string | null };

const fmtDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString("sq-AL") : "—");

/** Access state the app enforces (same rule as ProtectedRoute). */
const accessOf = (s: Sub) => {
  const now = Date.now();
  const trialEnd = s.trial_end ? Date.parse(s.trial_end) : s.created_at ? Date.parse(s.created_at) + 7 * 864e5 : 0;
  const pkgEnd = s.package_end_at ? Date.parse(s.package_end_at) : null;
  if (s.payment_status === "paid") return { label: "Paguar", tone: "default" as const };
  if (s.payment_status === "gift" && (pkgEnd === null || pkgEnd > now)) return { label: `Paketë nga Owner deri ${fmtDate(s.package_end_at)}`, tone: "default" as const };
  if (s.payment_status === "trial" && trialEnd > now) return { label: `Provë deri ${fmtDate(new Date(trialEnd).toISOString())}`, tone: "secondary" as const };
  return { label: "Pa akses", tone: "outline" as const };
};

/**
 * Subscriptions with the Owner's control: give any account a package for a
 * set number of days, or stop it. Admins only see the state.
 */
export const AdminOwnerPackages = ({
  subscriptions, profiles, isOwner, onResetUsage,
}: { subscriptions: Sub[]; profiles: Profile[]; isOwner: boolean; onResetUsage: (userId: string) => void }) => {
  const qc = useQueryClient();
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
    toast.success(days === 0 ? "Paketa u ndal" : `Paketa ${plan} u aktivizua për ${days} ditë`);
    qc.invalidateQueries({ queryKey: ["admin-subscriptions"] });
    qc.invalidateQueries({ queryKey: ["admin-audit-logs"] });
  };

  if (subscriptions.length === 0) {
    return <Card><CardContent className="py-6 text-center text-sm text-muted-foreground">Nuk ka abonime</CardContent></Card>;
  }

  return (
    <Card>
      <CardContent className="space-y-2 pt-4">
        {!isOwner && <p className="text-xs text-muted-foreground">Vetëm Owner mund të japë ose ndalë paketa.</p>}
        {subscriptions.map((s) => {
          const access = accessOf(s);
          const d = draft[s.user_id] ?? { plan: s.plan && s.plan !== "free" ? s.plan : (planKeys[0]?.key ?? "standard"), days: "30" };
          const days = Number(d.days);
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
                      <div><dt className="text-muted-foreground">Statusi i pagesës</dt><dd className="text-foreground">{s.payment_status}</dd></div>
                      <div><dt className="text-muted-foreground">Paketa mbaron</dt><dd className="text-foreground">{fmtDate(s.package_end_at)}</dd></div>
                      <div><dt className="text-muted-foreground">Përdorimi</dt><dd className="text-foreground">{s.leads_used}/{s.leads_limit} lead · {s.ai_replies_today} AI sot</dd></div>
                    </dl>
                    {isOwner && (
                      <div className="flex flex-wrap items-end gap-2">
                        <div>
                          <p className="mb-1 text-muted-foreground">Paketa</p>
                          <Select value={d.plan} onValueChange={(plan) => setDraft({ ...draft, [s.user_id]: { ...d, plan } })}>
                            <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {planKeys.map((p) => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <p className="mb-1 text-muted-foreground">Ditë</p>
                          <Input className="h-8 w-20 text-xs" type="number" min={1} max={3650} value={d.days}
                            onChange={(e) => setDraft({ ...draft, [s.user_id]: { ...d, days: e.target.value } })} />
                        </div>
                        {[7, 30, 90, 365].map((n) => (
                          <Button key={n} size="sm" variant="outline" className="h-8"
                            onClick={() => setDraft({ ...draft, [s.user_id]: { ...d, days: String(n) } })}>{n}</Button>
                        ))}
                        <Button size="sm" className="h-8" disabled={busy === s.user_id || !(days >= 1 && days <= 3650)}
                          onClick={() => run(s.user_id, d.plan, days)}>
                          <Gift className="mr-1 h-3.5 w-3.5" /> Aktivizo
                        </Button>
                        {s.payment_status === "gift" && (
                          <Button size="sm" variant="outline" className="h-8" disabled={busy === s.user_id}
                            onClick={() => window.confirm("Ta ndal paketën tani?") && run(s.user_id, s.plan, 0)}>
                            Ndalo
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" className="h-8" aria-label="Rivendos përdorimin"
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
