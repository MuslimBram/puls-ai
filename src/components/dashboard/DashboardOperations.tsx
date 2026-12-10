/**
 * Panelet operative të dashboard-it: çfarë po ndodh tani dhe çfarë duhet bërë më pas.
 * Të gjitha shifrat lexohen nga të dhënat reale të biznesit aktiv; asnjë vlerë e sajuar.
 */
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { differenceInCalendarDays, format, startOfMonth, addDays } from "date-fns";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  Briefcase,
  Clock,
  Megaphone,
  MessageSquare,
  Phone,
  Plug,
  Radar,
  Rocket,
  Target,
  UserPlus,
  Workflow,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useDeepAnalytics } from "@/hooks/useDeepAnalytics";
import { useInbox } from "@/hooks/useInbox";
import { useSq } from "@/lib/uiSq";

const STALE_DAYS = 7;

/** Kur ngarkimi dështon, shfaqet gabimi; nuk paraqitet zero sikur biznesi nuk ka aktivitet. */
const LoadError = ({ title, L }: { title: string; L: (en: string, al: string) => string }) => (
  <Card className="border-destructive/40">
    <CardContent className="py-6 text-sm text-muted-foreground">
      <p className="font-medium text-foreground">{title}</p>
      <p>{L("Data could not be loaded. Refresh the page; if it persists, check the connection.", "Të dhënat nuk u ngarkuan. Rifresko faqen; nëse vazhdon, kontrollo lidhjen.")}</p>
    </CardContent>
  </Card>
);

const useL = () => {
  const sq = useSq();
  return (en: string, al: string) => (sq ? al : en);
};

const money = (value: number, currency = "EUR") =>
  new Intl.NumberFormat("sq-AL", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);

// ─── Veprimet e shpejta ───
export const QuickActions = () => {
  const L = useL();
  const actions = [
    { href: "/leads", icon: UserPlus, label: L("New lead", "Lead i ri") },
    { href: "/campaigns", icon: Megaphone, label: L("New campaign", "Fushatë e re") },
    { href: "/connections", icon: Plug, label: L("Connect channel", "Lidh kanal") },
    { href: "/automations", icon: Workflow, label: L("New automation", "Automatizim i ri") },
  ];
  return (
    <div className="flex flex-wrap gap-2" aria-label={L("Quick actions", "Veprime të shpejta")}>
      {actions.map((a) => (
        <Button key={a.href} asChild size="sm" variant="outline" className="gap-1.5">
          <Link to={a.href}>
            <a.icon className="h-4 w-4" />
            {a.label}
          </Link>
        </Button>
      ))}
    </div>
  );
};

// ─── Veprimet në pritje ───
type StaleLead = {
  id: string;
  source_name: string | null;
  source_type: string | null;
  message_date: string;
  last_contacted_at: string | null;
  thread_id: string | null;
};

export const PendingActionsCard = () => {
  const L = useL();
  const { workspace } = useWorkspace();
  const wsId = workspace?.id;

  const { data, isError } = useQuery({
    queryKey: ["dashboard-pending-actions", wsId],
    enabled: !!wsId,
    queryFn: async () => {
      const staleBefore = addDays(new Date(), -STALE_DAYS).toISOString();
      const weekAgo = addDays(new Date(), -7).toISOString();
      const [stale, autos, workflowIds] = await Promise.all([
        supabase
          .from("leads")
          .select("id, source_name, source_type, message_date, last_contacted_at, thread_id")
          .eq("workspace_id", wsId!)
          .eq("is_deleted", false)
          .in("status", ["new", "contacted"])
          .lt("message_date", staleBefore)
          .or(`last_contacted_at.is.null,last_contacted_at.lt.${staleBefore}`)
          .order("message_date", { ascending: true })
          .limit(5),
        supabase.from("automation_workflows").select("is_active").eq("workspace_id", wsId!),
        supabase.from("automation_workflows").select("id").eq("workspace_id", wsId!),
      ]);
      if (stale.error) throw stale.error;
      if (autos.error) throw autos.error;
      if (workflowIds.error) throw workflowIds.error;
      const ids = (workflowIds.data ?? []).map((w) => w.id);
      let failed = 0;
      if (ids.length > 0) {
        const { count, error: logsError } = await supabase
          .from("automation_logs")
          .select("id", { count: "exact", head: true })
          .in("workflow_id", ids)
          .in("status", ["error", "failed"])
          .gte("created_at", weekAgo);
        if (logsError) throw logsError;
        failed = count ?? 0;
      }
      const rows = autos.data ?? [];
      return {
        stale: (stale.data ?? []) as StaleLead[],
        activeAutomations: rows.filter((r) => r.is_active).length,
        pausedAutomations: rows.filter((r) => !r.is_active).length,
        failedRuns: failed,
      };
    },
  });

  const { conversations } = useInbox();
  const awaitingReply = conversations.filter((c: any) => c.unreadCount > 0).length;

  const stale = data?.stale ?? [];
  const nothingPending = !!data && stale.length === 0 && awaitingReply === 0 && data.failedRuns === 0;
  if (isError) return <LoadError title={L("Pending actions", "Veprime në pritje")} L={L} />;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Clock className="h-4 w-4 text-primary" />
          {L("Pending actions", "Veprime në pritje")}
        </CardTitle>
        <CardDescription>{L("What needs you next.", "Çfarë kërkon vëmendjen tuaj tani.")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Link to="/inbox" className="rounded-lg border border-border p-2 hover:bg-muted/50">
            <p className="text-lg font-semibold text-foreground">{awaitingReply}</p>
            <p className="text-[11px] text-muted-foreground">{L("Awaiting reply", "Presin përgjigje")}</p>
          </Link>
          <Link to="/automations" className="rounded-lg border border-border p-2 hover:bg-muted/50">
            <p className="text-lg font-semibold text-foreground">
              {data?.activeAutomations ?? 0}
              <span className="text-xs font-normal text-muted-foreground"> / {data?.pausedAutomations ?? 0}</span>
            </p>
            <p className="text-[11px] text-muted-foreground">{L("Automations on / paused", "Automatizime aktive / ndalur")}</p>
          </Link>
          <Link to="/automations" className="rounded-lg border border-border p-2 hover:bg-muted/50">
            <p className={`text-lg font-semibold ${data?.failedRuns ? "text-destructive" : "text-foreground"}`}>{data?.failedRuns ?? 0}</p>
            <p className="text-[11px] text-muted-foreground">{L("Failed runs (7d)", "Dështime (7 ditë)")}</p>
          </Link>
        </div>

        {stale.length > 0 && (
          <div className="space-y-2 rounded-lg border border-yellow-500/30 bg-yellow-500/5 p-3">
            <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <AlertTriangle className="h-4 w-4 text-yellow-600" />
              {L(
                `Forgotten leads — no follow-up for over ${STALE_DAYS} days`,
                `Lead-e të harruara — pa follow-up mbi ${STALE_DAYS} ditë`,
              )}
            </p>
            {stale.map((lead) => {
              const days = differenceInCalendarDays(new Date(), new Date(lead.last_contacted_at ?? lead.message_date));
              return (
                <div key={lead.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate">
                    <span className="font-medium text-foreground">{lead.source_name ?? "—"}</span>
                    <span className="text-muted-foreground"> · {lead.source_type} · {days} {L("days", "ditë")}</span>
                  </span>
                  <Button asChild size="sm" variant="outline" className="h-7 shrink-0 text-xs">
                    <Link to={lead.thread_id ? `/inbox?thread=${lead.thread_id}` : "/leads"}>
                      {L("Restart follow-up", "Rifillo follow-up")}
                    </Link>
                  </Button>
                </div>
              );
            })}
          </div>
        )}

        {nothingPending && (
          <p className="text-sm text-muted-foreground">{L("Nothing is waiting on you right now.", "Tani për tani asgjë nuk pret për ju.")}</p>
        )}
      </CardContent>
    </Card>
  );
};

// ─── Pipeline & performanca ───
export const PipelineSnapshotCard = () => {
  const L = useL();
  const { workspace } = useWorkspace();
  const wsId = workspace?.id;
  const metrics = useDeepAnalytics("7d");

  const { data, isError } = useQuery({
    queryKey: ["dashboard-pipeline", wsId],
    enabled: !!wsId,
    queryFn: async () => {
      const monthStart = startOfMonth(new Date()).toISOString();
      const [leads, won] = await Promise.all([
        supabase.from("leads").select("status").eq("workspace_id", wsId!).eq("is_deleted", false),
        supabase.from("deals").select("deal_value, currency").eq("workspace_id", wsId!).gte("won_at", monthStart),
      ]);
      if (leads.error) throw leads.error;
      if (won.error) throw won.error;
      const counts: Record<string, number> = {};
      for (const row of leads.data ?? []) counts[row.status ?? "new"] = (counts[row.status ?? "new"] ?? 0) + 1;
      const wonRows = won.data ?? [];
      return {
        counts,
        wonCount: wonRows.length,
        wonValue: wonRows.reduce((sum, d) => sum + Number(d.deal_value ?? 0), 0),
        currency: wonRows[0]?.currency ?? "EUR",
      };
    },
  });

  const stages = [
    { key: "new", label: L("New", "Të rinj") },
    { key: "contacted", label: L("Contacted", "Kontaktuar") },
    { key: "qualified", label: L("Qualified", "Të kualifikuar") },
    { key: "converted", label: L("Won", "Fituar") },
  ];
  const total = Math.max(1, stages.reduce((s, st) => s + (data?.counts[st.key] ?? 0), 0));
  if (isError) return <LoadError title={L("Pipeline", "Pipeline")} L={L} />;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Target className="h-4 w-4 text-primary" />
          {L("Pipeline & performance", "Pipeline & performanca")}
        </CardTitle>
        <CardDescription>{L("Lead flow, response time and this month's revenue.", "Rrjedha e lead-eve, koha e përgjigjes dhe të ardhurat e këtij muaji.")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          {stages.map((st) => {
            const n = data?.counts[st.key] ?? 0;
            return (
              <div key={st.key} className="flex items-center gap-2 text-xs">
                <span className="w-24 shrink-0 text-muted-foreground">{st.label}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(n / total) * 100}%` }} />
                </div>
                <span className="w-8 text-right font-medium tabular-nums text-foreground">{n}</span>
              </div>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-2 text-center">
          <div className="rounded-lg border border-border p-2">
            <p className="text-lg font-semibold text-foreground">
              {metrics.isLoading ? "…" : metrics.avgResponseMin > 0 ? `${Math.round(metrics.avgResponseMin)} min` : "—"}
            </p>
            <p className="text-[11px] text-muted-foreground">{L("Avg. first response (7d)", "Përgjigja e parë mesatare (7 ditë)")}</p>
          </div>
          <div className="rounded-lg border border-border p-2">
            <p className="text-lg font-semibold text-foreground">{data ? money(data.wonValue, data.currency) : "…"}</p>
            <p className="text-[11px] text-muted-foreground">
              {L("Won this month", "Fituar këtë muaj")} · {data?.wonCount ?? 0} {L("deals", "marrëveshje")}
            </p>
          </div>
        </div>
        <Button asChild size="sm" variant="ghost" className="h-7 px-0 text-xs text-primary">
          <Link to="/analytics">{L("Open analytics", "Hap analitikën")} <ArrowRight className="ml-1 h-3 w-3" /></Link>
        </Button>
      </CardContent>
    </Card>
  );
};

// ─── Marrëveshjet (CRM) ───
export const DealsSnapshotCard = () => {
  const L = useL();
  const { workspace } = useWorkspace();
  const wsId = workspace?.id;

  const { data, isError } = useQuery({
    queryKey: ["dashboard-deals", wsId],
    enabled: !!wsId,
    queryFn: async () => {
      const [stages, deals] = await Promise.all([
        supabase.from("pipeline_stages").select("id, name, sort_order").eq("workspace_id", wsId!).order("sort_order"),
        supabase
          .from("deals")
          .select("id, title, contact_name, stage_id, deal_value, currency, expected_close_date")
          .eq("workspace_id", wsId!)
          .is("won_at", null)
          .is("lost_at", null),
      ]);
      if (stages.error) throw stages.error;
      if (deals.error) throw deals.error;
      return { stages: stages.data ?? [], deals: deals.data ?? [] };
    },
  });

  const open = data?.deals ?? [];
  const currency = open[0]?.currency ?? "EUR";
  const openValue = open
    .filter((d) => (d.currency ?? currency) === currency)
    .reduce((s, d) => s + Number(d.deal_value ?? 0), 0);
  const startOfToday = new Date(new Date().setHours(0, 0, 0, 0));
  const weekEnd = addDays(new Date(), 7);
  const closingSoon = open
    .filter((d) => {
      if (!d.expected_close_date) return false;
      const due = new Date(d.expected_close_date);
      return due >= startOfToday && due <= weekEnd;
    })
    .sort((a, b) => String(a.expected_close_date).localeCompare(String(b.expected_close_date)))
    .slice(0, 3);

  if (isError) return <LoadError title={L("Deals", "Marrëveshjet")} L={L} />;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Briefcase className="h-4 w-4 text-primary" />
          {L("Deals", "Marrëveshjet")}
        </CardTitle>
        <CardDescription>
          {open.length} {L("open", "të hapura")} · {money(openValue, currency)}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {open.length === 0 ? (
          <p className="text-sm text-muted-foreground">{L("No open deals yet.", "Ende s'ka marrëveshje të hapura.")}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {(data?.stages ?? []).map((st) => {
              const n = open.filter((d) => d.stage_id === st.id).length;
              return (
                <Badge key={st.id} variant={n > 0 ? "secondary" : "outline"} className="text-xs">
                  {st.name}: {n}
                </Badge>
              );
            })}
          </div>
        )}
        {closingSoon.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">{L("To close this week", "Për t'u mbyllur këtë javë")}</p>
            {closingSoon.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-foreground">{d.title || d.contact_name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {money(Number(d.deal_value ?? 0), d.currency ?? currency)} · {format(new Date(d.expected_close_date!), "dd.MM")}
                </span>
              </div>
            ))}
          </div>
        )}
        <Button asChild size="sm" variant="ghost" className="h-7 px-0 text-xs text-primary">
          <Link to="/crm">{L("Open CRM", "Hap CRM-në")} <ArrowRight className="ml-1 h-3 w-3" /></Link>
        </Button>
      </CardContent>
    </Card>
  );
};

// ─── Bisedat e fundit ───
export const RecentConversationsCard = () => {
  const L = useL();
  const { conversations, isLoading } = useInbox();
  const recent = conversations.slice(0, 5);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageSquare className="h-4 w-4 text-primary" />
          {L("Recent conversations", "Bisedat e fundit")}
        </CardTitle>
        <CardDescription>{L("Unread conversations are highlighted.", "Bisedat e palexuara dalin të theksuara.")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{L("Loading...", "Duke u ngarkuar...")}</p>
        ) : recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">{L("No conversations yet.", "Ende s'ka biseda.")}</p>
        ) : (
          recent.map((c: any) => {
            const unread = c.unreadCount > 0;
            return (
              <div
                key={c.id}
                className={`rounded-lg border p-3 ${unread ? "border-primary/40 bg-primary/5" : "border-border"}`}
              >
                <div className="mb-1 flex items-center gap-2">
                  <span className={`truncate text-sm ${unread ? "font-semibold text-foreground" : "text-foreground"}`}>
                    {c.contactName}
                  </span>
                  <Badge variant="secondary" className="text-[10px]">{c.channelType}</Badge>
                  {unread && <Badge className="ml-auto text-[10px]">{c.unreadCount}</Badge>}
                </div>
                <p className="line-clamp-1 text-xs text-muted-foreground">{c.latest?.message_content}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                    <Link to={`/inbox?thread=${c.id}`}>{L("Reply", "Përgjigju")}</Link>
                  </Button>
                  {c.latest?.lead_id && (
                    <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                      <Link to={`/reply-workspace?leadId=${c.latest.lead_id}`}>{L("AI draft", "Draft me AI")}</Link>
                    </Button>
                  )}
                </div>
              </div>
            );
          })
        )}
        <Button asChild size="sm" variant="ghost" className="h-7 px-0 text-xs text-primary">
          <Link to="/inbox">{L("Open inbox", "Hap inbox-in")} <ArrowRight className="ml-1 h-3 w-3" /></Link>
        </Button>
      </CardContent>
    </Card>
  );
};

// ─── Aktiviteti ───
export const ActivityFeedCard = () => {
  const L = useL();
  const { workspace } = useWorkspace();
  const wsId = workspace?.id;

  const { data: items = [] } = useQuery({
    queryKey: ["dashboard-activity", wsId],
    enabled: !!wsId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("business_notifications")
        .select("id, title, message, action_url, is_read, created_at")
        .eq("workspace_id", wsId!)
        .eq("is_dismissed", false)
        .order("created_at", { ascending: false })
        .limit(6);
      if (error) throw error;
      return data ?? [];
    },
  });

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Bell className="h-4 w-4 text-primary" />
          {L("Activity", "Aktiviteti")}
        </CardTitle>
        <CardDescription>{L("Latest events in this workspace.", "Ngjarjet e fundit në këtë biznes.")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{L("No activity yet.", "Ende s'ka aktivitet.")}</p>
        ) : (
          items.map((n) => {
            const body = (
              <div className="flex items-start gap-2">
                <Activity className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${n.is_read ? "text-muted-foreground" : "text-primary"}`} />
                <div className="min-w-0">
                  <p className={`truncate text-sm ${n.is_read ? "text-muted-foreground" : "font-medium text-foreground"}`}>{n.title}</p>
                  <p className="text-[11px] text-muted-foreground">{format(new Date(n.created_at), "dd.MM.yyyy HH:mm")}</p>
                </div>
              </div>
            );
            return n.action_url ? (
              <Link key={n.id} to={n.action_url} className="block rounded-md p-1 hover:bg-muted/50">{body}</Link>
            ) : (
              <div key={n.id} className="p-1">{body}</div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
};

// ─── Mjete të tjera ───
export const MoreToolsCard = () => {
  const L = useL();
  const tools = [
    { href: "/telephony", icon: Phone, title: L("Telephony", "Telefonia"), text: L("Calls, recordings and AI receptionist.", "Thirrje, regjistrime dhe recepsionist me AI.") },
    { href: "/campaigns", icon: Megaphone, title: L("Campaigns", "Fushatat"), text: L("Plan and run campaigns across channels.", "Planifikoni dhe nisni fushata në kanale.") },
    { href: "/sales-engine", icon: Rocket, title: L("Sales Engine", "Motori i shitjeve"), text: L("Turn conversations into sales steps.", "Kthejini bisedat në hapa shitjeje.") },
    { href: "/sources", icon: Radar, title: L("Business Scanner", "Skaneri i biznesit"), text: L("What your audience and competitors say.", "Çfarë thonë audienca dhe konkurrentët.") },
  ];
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{L("More in Pulse AI", "Më shumë në Pulse AI")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {tools.map((t) => (
          <Link key={t.href} to={t.href} className="rounded-lg border border-border p-3 hover:bg-muted/50">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <t.icon className="h-4 w-4 text-primary" />
              {t.title}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{t.text}</p>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
};
