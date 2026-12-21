import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ArrowDownRight, ArrowUpRight, CheckCircle2, Copy, ExternalLink, Loader2, Lock, RefreshCw, Search, Unplug,
} from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Totals = { clicks: number; impressions: number; ctr: number; position: number };
type QueryRow = { query: string; clicks: number; impressions: number; ctr: number; position: number; prev_clicks: number };
type PageRow = { page: string; clicks: number; impressions: number; ctr: number; position: number };
type Drop = { query: string; prev_clicks: number; clicks: number };
type Sitemap = { path: string; last_downloaded: string | null; errors: number; warnings: number; is_pending: boolean };
type Ai = {
  summary: string;
  actions: Array<{ title: string; detail: string; priority: "high" | "medium" | "low" }>;
  title_ideas: Array<{ query: string; title: string; description: string }>;
};
type Report = {
  site: string;
  period: { start: string; end: string; prev_start: string; prev_end: string };
  totals: Totals;
  prev_totals: Totals;
  top_queries: QueryRow[];
  opportunities: QueryRow[];
  drops: Drop[];
  top_pages: PageRow[];
  sitemaps: Sitemap[];
  ai: Ai | null;
  generated_at: string;
};
type ReportRow = { id: string; site_url: string; week_start: string; language: string; report: Report; created_at: string };
type Site = { site_url: string; verified_at: string | null };

const KNOWN_ERRORS = [
  "not_configured", "no_access", "site_not_found", "invalid_site", "not_connected", "google_auth_failed", "google_error",
];
const db = () => supabase as unknown as SupabaseClient;

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("seo-audit", { body });
  let code: string | undefined = data?.error;
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    code = await ctx.json().then((b: { error?: string }) => b?.error).catch(() => undefined);
  }
  if (error || data?.error) throw new Error(code && KNOWN_ERRORS.includes(code) ? code : "generic");
  return data as T;
}

function Change({ now, prev, invert = false, suffix = "" }: { now: number; prev: number; invert?: boolean; suffix?: string }) {
  if (!prev) return null;
  const diff = now - prev;
  if (Math.abs(diff) < 0.0001) return <span className="text-xs text-muted-foreground">=</span>;
  const good = invert ? diff < 0 : diff > 0;
  const Icon = diff > 0 ? ArrowUpRight : ArrowDownRight;
  const pct = Math.round((diff / prev) * 100);
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${good ? "text-emerald-600" : "text-red-600"}`}>
      <Icon className="h-3 w-3" />
      {suffix ? `${diff > 0 ? "+" : ""}${Math.round(diff * 10) / 10}${suffix}` : `${pct > 0 ? "+" : ""}${pct}%`}
    </span>
  );
}

export default function SeoPulse() {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const language = i18n.language?.startsWith("sq") ? "sq" : "en";
  const locale = language === "sq" ? "sq-AL" : "en-GB";
  const [siteInput, setSiteInput] = useState("");

  const status = useQuery({
    queryKey: ["seo-pulse-status"],
    queryFn: () => call<{ configured: boolean; service_email: string | null }>({ action: "gsc_status" }),
  });

  const site = useQuery({
    queryKey: ["seo-pulse-site"],
    queryFn: async () => {
      const { data, error } = await db().from("seo_pulse_sites").select("site_url, verified_at").maybeSingle();
      if (error) throw error;
      return (data as Site | null) ?? null;
    },
  });

  const report = useQuery({
    queryKey: ["seo-pulse-report", site.data?.site_url, language],
    enabled: !!site.data,
    retry: false,
    queryFn: () => call<{ report: ReportRow }>({ action: "gsc_report", language }).then((r) => r.report),
  });

  const history = useQuery({
    queryKey: ["seo-pulse-history", site.data?.site_url, language],
    enabled: !!site.data,
    queryFn: async () => {
      const { data, error } = await db().from("seo_pulse_reports")
        .select("id, site_url, week_start, language, report, created_at")
        .eq("language", language).order("week_start", { ascending: false }).limit(12);
      if (error) throw error;
      return (data ?? []) as ReportRow[];
    },
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const errorText = (e: unknown) => {
    const code = e instanceof Error ? e.message : "generic";
    return t(`seoPulse.errors.${KNOWN_ERRORS.includes(code) ? code : "generic"}`);
  };

  const connect = useMutation({
    mutationFn: () => call<{ site_url: string }>({ action: "gsc_connect", site: siteInput }),
    onSuccess: (r) => {
      toast({ title: t("seoPulse.connected"), description: r.site_url });
      setSiteInput("");
      qc.invalidateQueries({ queryKey: ["seo-pulse-site"] });
    },
    onError: (e) => toast({ title: errorText(e), variant: "destructive" }),
  });

  const refresh = useMutation({
    mutationFn: () => call<{ report: ReportRow; refreshed: boolean }>({ action: "gsc_report", language, force: true }),
    onSuccess: (r) => {
      if (!r.refreshed) toast({ title: t("seoPulse.alreadyFresh") });
      setSelectedId(null);
      qc.setQueryData(["seo-pulse-report", site.data?.site_url, language], r.report);
      qc.invalidateQueries({ queryKey: ["seo-pulse-history"] });
    },
    onError: (e) => toast({ title: errorText(e), variant: "destructive" }),
  });

  const disconnect = useMutation({
    mutationFn: () => call({ action: "gsc_disconnect" }),
    onSuccess: () => {
      setSelectedId(null);
      qc.invalidateQueries({ queryKey: ["seo-pulse-site"] });
      qc.removeQueries({ queryKey: ["seo-pulse-report"] });
      qc.removeQueries({ queryKey: ["seo-pulse-history"] });
    },
    onError: (e) => toast({ title: errorText(e), variant: "destructive" }),
  });

  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: t("seoPulse.copied") });
  };

  const shown: ReportRow | undefined =
    (selectedId ? history.data?.find((h) => h.id === selectedId) : undefined) ?? report.data;
  const r = shown?.report;
  const fmtDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short" });
  const num = (n: number) => n.toLocaleString(locale);

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              <Search className="h-6 w-6 text-primary" /> SEO Pulse
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">{t("seoPulse.free")}</Badge>
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("seoPulse.tagline")}</p>
          </div>
          {site.data && (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
                {refresh.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}
                {t("seoPulse.refresh")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>
                <Unplug className="mr-1 h-4 w-4" /> {t("seoPulse.disconnect")}
              </Button>
            </div>
          )}
        </div>

        {status.data && !status.data.configured && (
          <Card className="border-amber-300 bg-amber-50 dark:bg-amber-950/20">
            <CardContent className="py-4 text-sm">{t("seoPulse.notConfigured")}</CardContent>
          </Card>
        )}

        {site.isLoading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : !site.data ? (
          <Card>
            <CardHeader><CardTitle className="text-lg">{t("seoPulse.setup.title")}</CardTitle></CardHeader>
            <CardContent className="space-y-5 text-sm">
              <ol className="space-y-4">
                <li>
                  <p className="font-medium">1. {t("seoPulse.setup.step1")}</p>
                  <p className="text-muted-foreground">{t("seoPulse.setup.step1Detail")}</p>
                  <a className="mt-1 inline-flex items-center gap-1 text-primary underline" href="https://search.google.com/search-console" target="_blank" rel="noreferrer">
                    Google Search Console <ExternalLink className="h-3 w-3" />
                  </a>
                </li>
                <li>
                  <p className="font-medium">2. {t("seoPulse.setup.step2")}</p>
                  <p className="text-muted-foreground">{t("seoPulse.setup.step2Detail")}</p>
                  {status.data?.service_email && (
                    <div className="mt-2 flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs">
                      <span className="truncate">{status.data.service_email}</span>
                      <Button variant="ghost" size="icon" className="ml-auto h-7 w-7 shrink-0" onClick={() => copy(status.data!.service_email!)}>
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </li>
                <li>
                  <p className="font-medium">3. {t("seoPulse.setup.step3")}</p>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <div className="flex-1">
                      <Label htmlFor="site" className="sr-only">{t("seoPulse.setup.siteLabel")}</Label>
                      <Input id="site" value={siteInput} onChange={(e) => setSiteInput(e.target.value)} placeholder="example.com" />
                    </div>
                    <Button onClick={() => connect.mutate()} disabled={!siteInput.trim() || connect.isPending || !status.data?.configured}>
                      {connect.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                      {t("seoPulse.setup.verify")}
                    </Button>
                  </div>
                </li>
              </ol>
              <p className="flex items-start gap-2 text-xs text-muted-foreground">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {t("seoPulse.privacy")}
              </p>
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span className="font-medium text-foreground">{site.data.site_url}</span>
              {r && <span>· {t("seoPulse.period", { start: fmtDate(r.period.start), end: fmtDate(r.period.end) })}</span>}
              {(history.data?.length ?? 0) > 1 && (
                <select
                  className="ml-auto rounded-md border bg-background px-2 py-1 text-xs"
                  value={selectedId ?? ""}
                  onChange={(e) => setSelectedId(e.target.value || null)}
                  aria-label={t("seoPulse.history")}
                >
                  <option value="">{t("seoPulse.thisWeek")}</option>
                  {history.data!.slice(1).map((h) => (
                    <option key={h.id} value={h.id}>{t("seoPulse.weekOf", { date: fmtDate(h.week_start) })}</option>
                  ))}
                </select>
              )}
            </div>

            {report.isLoading && !selectedId ? (
              <Card><CardContent className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" /> {t("seoPulse.generating")}
              </CardContent></Card>
            ) : report.isError && !selectedId ? (
              <Card><CardContent className="py-8 text-center text-sm text-red-600">{errorText(report.error)}</CardContent></Card>
            ) : r ? (
              <>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {([
                    ["clicks", num(r.totals.clicks), <Change key="c" now={r.totals.clicks} prev={r.prev_totals.clicks} />],
                    ["impressions", num(r.totals.impressions), <Change key="i" now={r.totals.impressions} prev={r.prev_totals.impressions} />],
                    ["ctr", `${r.totals.ctr}%`, <Change key="t" now={r.totals.ctr} prev={r.prev_totals.ctr} suffix="%" />],
                    ["position", String(r.totals.position || "—"), <Change key="p" now={r.totals.position} prev={r.prev_totals.position} invert suffix="" />],
                  ] as const).map(([key, value, change]) => (
                    <Card key={key}>
                      <CardContent className="space-y-1 py-4">
                        <p className="text-xs text-muted-foreground">{t(`seoPulse.kpi.${key}`)}</p>
                        <p className="text-2xl font-semibold">{value}</p>
                        {change}
                      </CardContent>
                    </Card>
                  ))}
                </div>

                {r.totals.impressions === 0 && (
                  <Card><CardContent className="py-6 text-center text-sm text-muted-foreground">{t("seoPulse.noData")}</CardContent></Card>
                )}

                {r.ai && (
                  <Card>
                    <CardHeader><CardTitle className="text-base">{t("seoPulse.summary")}</CardTitle></CardHeader>
                    <CardContent className="space-y-4 text-sm">
                      <p>{r.ai.summary}</p>
                      {r.ai.actions?.length > 0 && (
                        <div className="space-y-2">
                          <p className="font-medium">{t("seoPulse.actions")}</p>
                          {r.ai.actions.map((a, i) => (
                            <div key={i} className="rounded-md border p-3">
                              <div className="flex items-center gap-2">
                                <Badge variant={a.priority === "high" ? "destructive" : "secondary"}>{t(`seoPulse.priority.${a.priority}`)}</Badge>
                                <span className="font-medium">{a.title}</span>
                              </div>
                              <p className="mt-1 text-muted-foreground">{a.detail}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}

                {r.opportunities.length > 0 && (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">{t("seoPulse.opportunities")}</CardTitle>
                      <p className="text-xs text-muted-foreground">{t("seoPulse.opportunitiesHint")}</p>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <QueryTable rows={r.opportunities} t={t} num={num} />
                      {(r.ai?.title_ideas?.length ?? 0) > 0 && (
                        <div className="space-y-2 pt-2">
                          <p className="font-medium">{t("seoPulse.titleIdeas")}</p>
                          {r.ai!.title_ideas.map((idea, i) => (
                            <div key={i} className="rounded-md border p-3">
                              <p className="text-xs text-muted-foreground">“{idea.query}”</p>
                              <p className="font-medium text-blue-700 dark:text-blue-400">{idea.title}</p>
                              <p className="text-muted-foreground">{idea.description}</p>
                              <Button variant="ghost" size="sm" className="mt-1 h-7 px-2" onClick={() => copy(`${idea.title}\n${idea.description}`)}>
                                <Copy className="mr-1 h-3.5 w-3.5" /> {t("seoPulse.copy")}
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}

                {r.top_queries.length > 0 && (
                  <Card>
                    <CardHeader><CardTitle className="text-base">{t("seoPulse.topQueries")}</CardTitle></CardHeader>
                    <CardContent className="text-sm"><QueryTable rows={r.top_queries} t={t} num={num} showChange /></CardContent>
                  </Card>
                )}

                {r.drops.length > 0 && (
                  <Card>
                    <CardHeader><CardTitle className="text-base">{t("seoPulse.drops")}</CardTitle></CardHeader>
                    <CardContent className="space-y-1 text-sm">
                      {r.drops.map((d) => (
                        <div key={d.query} className="flex justify-between gap-3 border-b py-1.5 last:border-0">
                          <span className="truncate">{d.query}</span>
                          <span className="shrink-0 text-red-600">{d.prev_clicks} → {d.clicks}</span>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}

                {r.top_pages.length > 0 && (
                  <Card>
                    <CardHeader><CardTitle className="text-base">{t("seoPulse.topPages")}</CardTitle></CardHeader>
                    <CardContent className="space-y-1 text-sm">
                      {r.top_pages.map((p) => (
                        <div key={p.page} className="flex justify-between gap-3 border-b py-1.5 last:border-0">
                          <a href={p.page} target="_blank" rel="noreferrer" className="truncate text-primary hover:underline">{p.page.replace(/^https?:\/\//, "")}</a>
                          <span className="shrink-0 text-muted-foreground">{num(p.clicks)} · {p.ctr}%</span>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}

                <Card>
                  <CardHeader><CardTitle className="text-base">{t("seoPulse.sitemaps")}</CardTitle></CardHeader>
                  <CardContent className="space-y-1 text-sm">
                    {r.sitemaps.length === 0 ? (
                      <p className="text-muted-foreground">{t("seoPulse.noSitemaps")}</p>
                    ) : r.sitemaps.map((s) => (
                      <div key={s.path} className="flex justify-between gap-3 border-b py-1.5 last:border-0">
                        <span className="truncate">{s.path}</span>
                        <span className={`shrink-0 ${s.errors ? "text-red-600" : "text-emerald-600"}`}>
                          {s.errors ? t("seoPulse.sitemapErrors", { count: s.errors }) : t("seoPulse.sitemapOk")}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <p className="text-center text-xs text-muted-foreground">
                  {t("seoPulse.generatedAt", { date: new Date(r.generated_at).toLocaleString(locale) })} · {t("seoPulse.weeklyNote")}
                </p>
              </>
            ) : null}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}

function QueryTable({ rows, t, num, showChange = false }: {
  rows: QueryRow[];
  t: (k: string) => string;
  num: (n: number) => string;
  showChange?: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-2 font-normal">{t("seoPulse.col.query")}</th>
            <th className="px-2 py-1 text-right font-normal">{t("seoPulse.kpi.clicks")}</th>
            <th className="px-2 py-1 text-right font-normal">{t("seoPulse.kpi.impressions")}</th>
            <th className="px-2 py-1 text-right font-normal">CTR</th>
            <th className="py-1 pl-2 text-right font-normal">{t("seoPulse.col.pos")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((q) => (
            <tr key={q.query} className="border-t">
              <td className="max-w-[220px] truncate py-1.5 pr-2">{q.query}</td>
              <td className="px-2 py-1.5 text-right">
                {num(q.clicks)} {showChange && <Change now={q.clicks} prev={q.prev_clicks} />}
              </td>
              <td className="px-2 py-1.5 text-right">{num(q.impressions)}</td>
              <td className="px-2 py-1.5 text-right">{q.ctr}%</td>
              <td className="py-1.5 pl-2 text-right">{q.position}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
