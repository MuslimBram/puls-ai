/**
 * Kreu i panelit të biznesit: identiteti, periudha, KPI-të me krahasim dhe paralajmërimet.
 * Çdo shifër vjen nga databaza për përdoruesin aktiv. Kur një burim mungon, shfaqet "—",
 * kurrë një zero e sajuar. Të ardhurat nuk shfaqen pa burim shitjesh të lidhur.
 */
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Inbox, MessageSquare, Plug, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useSq } from "@/lib/uiSq";
import { channelsNeedingAttention, percentChange, type ChannelLite } from "@/lib/dashboardKpis";

export type PeriodDays = 7 | 30 | 90;
export const PERIODS: PeriodDays[] = [7, 30, 90];

const useL = () => {
  const sq = useSq();
  return (en: string, al: string) => (sq ? al : en);
};

const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

export const useDashboardKpis = (userId: string | undefined, days: PeriodDays) =>
  useQuery({
    queryKey: ["dashboard-kpis", userId, days],
    enabled: !!userId,
    queryFn: async () => {
      const since = isoDaysAgo(days);
      const prevSince = isoDaysAgo(days * 2);
      const count = async (table: "leads" | "inbox_messages", from: string, to?: string, extra?: (q: any) => any) => {
        let q: any = supabase.from(table).select("id", { count: "exact", head: true }).eq("user_id", userId!).gte("created_at", from);
        if (to) q = q.lt("created_at", to);
        if (extra) q = extra(q);
        const { count: c, error } = await q;
        if (error) throw error;
        return c ?? 0;
      };
      const [leadsNow, leadsPrev, inboundNow, inboundPrev] = await Promise.all([
        count("leads", since),
        count("leads", prevSince, since),
        count("inbox_messages", since, undefined, (q) => q.eq("direction", "inbound")),
        count("inbox_messages", prevSince, since, (q) => q.eq("direction", "inbound")),
      ]);
      return { leadsNow, leadsPrev, inboundNow, inboundPrev };
    },
  });

export const BusinessHeader = ({
  name,
  industry,
  city,
  days,
  onDays,
  attention,
}: {
  name: string;
  industry?: string | null;
  city?: string | null;
  days: PeriodDays;
  onDays: (d: PeriodDays) => void;
  attention: number;
}) => {
  const L = useL();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="truncate text-2xl font-bold text-foreground">{name}</h2>
        <p className="text-sm text-muted-foreground">{[industry, city].filter(Boolean).join(" · ") || L("Business overview", "Përmbledhja e biznesit")}</p>
      </div>
      <div className="flex items-center gap-3">
        {attention > 0 ? (
          <Badge variant="destructive" className="gap-1">
            <AlertTriangle className="h-3 w-3" />
            {L(`${attention} need attention`, `${attention} kërkojnë vëmendje`)}
          </Badge>
        ) : (
          <Badge variant="default">{L("All running", "Gjithçka punon")}</Badge>
        )}
        <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label={L("Period", "Periudha")}>
          {PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onDays(p)}
              aria-pressed={days === p}
              className={`rounded px-2.5 py-1 text-xs font-medium ${days === p ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              {p}{L("d", " d")}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

const Delta = ({ change }: { change: number | null }) => {
  const L = useL();
  if (change === null) return <span className="text-xs text-muted-foreground">{L("No earlier period to compare", "Pa periudhë të mëparshme për krahasim")}</span>;
  const up = change >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${up ? "text-emerald-600" : "text-destructive"}`}>
      <Icon className="h-3 w-3" />
      {up ? "+" : ""}{change}% {L("vs previous period", "kundrejt periudhës së mëparshme")}
    </span>
  );
};

const Kpi = ({ icon: Icon, label, value, children }: { icon: typeof Users; label: string; value: string; children?: React.ReactNode }) => (
  <Card>
    <CardContent className="flex items-start gap-3 pt-6">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
        <Icon className="h-5 w-5 text-primary" />
      </div>
      <div className="min-w-0">
        <p className="text-2xl font-bold text-foreground">{value}</p>
        <p className="text-xs text-muted-foreground">{label}</p>
        {children}
      </div>
    </CardContent>
  </Card>
);

export const KpiRow = ({
  days,
  kpis,
  loading,
  unread,
  activeChannels,
  totalChannels,
}: {
  days: PeriodDays;
  kpis?: { leadsNow: number; leadsPrev: number; inboundNow: number; inboundPrev: number };
  loading: boolean;
  unread: number;
  activeChannels: number;
  totalChannels: number;
}) => {
  const L = useL();
  const dash = "—";
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi icon={Users} label={L(`New leads · ${days} days`, `Lead-e të reja · ${days} ditë`)} value={loading || !kpis ? dash : String(kpis.leadsNow)}>
        {kpis && <Delta change={percentChange(kpis.leadsNow, kpis.leadsPrev)} />}
      </Kpi>
      <Kpi icon={MessageSquare} label={L(`Inbound messages · ${days} days`, `Mesazhe hyrëse · ${days} ditë`)} value={loading || !kpis ? dash : String(kpis.inboundNow)}>
        {kpis && <Delta change={percentChange(kpis.inboundNow, kpis.inboundPrev)} />}
      </Kpi>
      <Kpi icon={Inbox} label={L("Awaiting reply", "Presin përgjigje")} value={String(unread)}>
        <Link to="/inbox" className="text-xs text-primary hover:underline">{L("Open Inbox", "Hap Inbox")}</Link>
      </Kpi>
      <Kpi icon={Plug} label={L("Active channels", "Kanale aktive")} value={`${activeChannels} / ${totalChannels}`}>
        <Link to="/connections" className="text-xs text-primary hover:underline">{L("Manage", "Menaxho")}</Link>
      </Kpi>
    </div>
  );
};

export const AttentionPanel = ({ channels }: { channels: ChannelLite[] }) => {
  const L = useL();
  const bad = channelsNeedingAttention(channels);
  if (bad.length === 0) return null;
  return (
    <Card className="border-destructive/40">
      <CardContent className="space-y-2 pt-6">
        <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <AlertTriangle className="h-4 w-4 text-destructive" />
          {L("Needs your attention", "Kërkon vëmendjen tënde")}
        </p>
        {bad.map((c) => (
          <div key={c.id} className="flex items-center justify-between gap-3 text-sm">
            <span className="truncate text-foreground">
              {c.channel_name} <span className="text-muted-foreground">({c.channel_type})</span>
              {c.last_error ? <span className="ml-2 text-xs text-muted-foreground">{c.last_error}</span> : null}
            </span>
            <Link to="/connections" className="shrink-0 text-xs text-primary hover:underline">
              {L("Fix", "Rregullo")}
            </Link>
          </div>
        ))}
      </CardContent>
    </Card>
  );
};
