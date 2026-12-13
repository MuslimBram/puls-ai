// src/components/dashboard/AdsSpendWidget.tsx
// ============================================================
// CEO Dashboard: Meta Ads + Google Ads spend, leads, ROAS proxy.
// Tërheq nga *_ads_cache. Kur llogaria e reklamave është e lidhur,
// sinkronizon vetë (në heshtje) nëse të dhënat mungojnë ose janë mbi 24 orë;
// kur nuk është e lidhur, tregon hapin e konfigurimit në vend të butonit Sync.
// ============================================================

import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Facebook, RefreshCw, TrendingUp, DollarSign, MousePointerClick, Target, Plug } from "lucide-react";
import { useMetaAds, useGoogleAds, useSyncAds } from "@/hooks/useAdsSpend";
import { useChannels } from "@/hooks/useChannels";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { useSq } from "@/lib/uiSq";

const STALE_MS = 24 * 60 * 60 * 1000;

const fmt = (n: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n);
const fmtMoney = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

interface ProviderCardProps {
  title: string;
  icon: React.ReactNode;
  resultLabel: string;
  data: ReturnType<typeof useMetaAds>["data"];
  isLoading: boolean;
  connected: boolean;
  onSync: () => void;
  syncing: boolean;
  sq: boolean;
}

const ProviderCard = ({ title, icon, resultLabel, data, isLoading, connected, onSync, syncing, sq }: ProviderCardProps) => {
  const L = (en: string, al: string) => (sq ? al : en);
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              {icon}
              {title}
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              {data
                ? `${data.date_start} → ${data.date_stop}`
                : connected
                  ? L("Syncing automatically…", "Po sinkronizohet vetë…")
                  : L("Ad account not connected", "Llogaria e reklamave s'është lidhur")}
            </CardDescription>
          </div>
          {connected && (
            <Button
              size="sm"
              variant="outline"
              onClick={onSync}
              disabled={syncing}
              aria-label={`${L("Sync", "Sinkronizo")} ${title}`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-24 animate-pulse rounded bg-muted/40" />
        ) : !connected ? (
          <div className="flex flex-col items-center gap-2 py-3 text-center text-xs text-muted-foreground">
            {L(
              `Connect your ${title} account to see spend and results here. After that it refreshes by itself when you open the dashboard, at most once a day.`,
              `Lidhni llogarinë ${title} për të parë shpenzimet dhe rezultatet këtu. Pas kësaj rifreskohet vetë kur hapni panelin, jo më shumë se një herë në ditë.`,
            )}
            <Button asChild size="sm" variant="outline" className="gap-1">
              <Link to="/connections"><Plug className="h-3.5 w-3.5" />{L("Connect account", "Lidh llogarinë")}</Link>
            </Button>
          </div>
        ) : !data ? (
          <div className="py-4 text-center text-xs text-muted-foreground">
            {syncing
              ? L("Pulling the last 30 days…", "Po merren 30 ditët e fundit…")
              : L("No data returned for the last 30 days yet.", "Ende s'ka të dhëna për 30 ditët e fundit.")}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Metric icon={<DollarSign className="h-3.5 w-3.5" />} label={L("Spend", "Shpenzime")} value={fmtMoney(data.spend)} highlight />
            <Metric icon={<Target className="h-3.5 w-3.5" />} label={resultLabel} value={fmt(data.leads_or_conversions)} />
            <Metric icon={<MousePointerClick className="h-3.5 w-3.5" />} label={L("Clicks", "Klikime")} value={fmt(data.clicks)} />
            <Metric icon={<TrendingUp className="h-3.5 w-3.5" />} label="CTR" value={`${data.ctr.toFixed(2)}%`} />
            <div className="col-span-2 flex items-center justify-between rounded-md border border-border p-2">
              <span className="text-xs text-muted-foreground">{L("Cost", "Kosto")} / {resultLabel.toLowerCase()}</span>
              <Badge variant="secondary" className="text-xs">
                {data.leads_or_conversions > 0 ? fmtMoney(data.cost_per_result) : "—"}
              </Badge>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

const Metric = ({ icon, label, value, highlight }: { icon: React.ReactNode; label: string; value: string; highlight?: boolean }) => (
  <div className="rounded-md border border-border p-2">
    <div className="flex items-center gap-1 text-xs text-muted-foreground">
      {icon}
      <span>{label}</span>
    </div>
    <p className={`mt-0.5 font-bold ${highlight ? "text-lg text-foreground" : "text-sm text-foreground"}`}>{value}</p>
  </div>
);

// Simple inline Google icon (lucide has no brand icon)
const GoogleIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.56c2.08-1.92 3.28-4.74 3.28-8.1Z"/>
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.65l-3.56-2.77c-.99.66-2.25 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"/>
    <path fill="#FBBC05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84Z"/>
    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.05l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z"/>
  </svg>
);

const isStale = (syncedAt?: string) => !syncedAt || Date.now() - new Date(syncedAt).getTime() > STALE_MS;

export const AdsSpendWidget = () => {
  const sq = useSq();
  const meta = useMetaAds();
  const google = useGoogleAds();
  const sync = useSyncAds();
  const { channels } = useChannels();
  const { workspace } = useWorkspace();

  // Të njëjtat lloje kanalesh që lexojnë sync-meta-ads dhe sync-google-ads.
  const isConnected = (types: string[]) =>
    (channels ?? []).some((c: any) => types.includes(c.channel_type) && c.connection_status === "connected");
  const metaConnected = isConnected(["meta_ads", "meta"]);
  const googleConnected = isConnected(["google_ads", "google"]);

  // Sinkronizim automatik, një herë për seancë për çdo ofrues, kur të dhënat mungojnë ose janë të vjetra.
  useEffect(() => {
    if (!workspace?.id) return;
    const attempts: Array<["meta" | "google", boolean, boolean, string | undefined]> = [
      ["meta", metaConnected, meta.isLoading, meta.data?.synced_at],
      ["google", googleConnected, google.isLoading, google.data?.synced_at],
    ];
    for (const [provider, connected, loading, syncedAt] of attempts) {
      const key = `pulse-ads-autosync-${provider}-${workspace.id}`;
      if (!connected || loading || !isStale(syncedAt) || sessionStorage.getItem(key)) continue;
      sessionStorage.setItem(key, "1");
      sync.mutate({ provider, silent: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace?.id, metaConnected, googleConnected, meta.isLoading, google.isLoading, meta.data?.synced_at, google.data?.synced_at]);

  const syncingProvider = sync.isPending
    ? typeof sync.variables === "string" ? sync.variables : sync.variables?.provider
    : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-foreground">{sq ? "Shpenzimet për reklama" : "Ad Spend"}</h2>
          <p className="text-xs text-muted-foreground">
            {sq ? "30 ditët e fundit në Meta & Google Ads" : "Last 30 days across Meta & Google Ads"}
          </p>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link to="/support?request=ads">{sq ? "Kërko reklama të menaxhuara" : "Request managed ads"}</Link>
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <ProviderCard
          title="Meta Ads"
          icon={<Facebook className="h-4 w-4 text-blue-500" />}
          resultLabel={sq ? "Lead-e" : "Leads"}
          data={meta.data}
          isLoading={meta.isLoading}
          connected={metaConnected}
          onSync={() => sync.mutate("meta")}
          syncing={syncingProvider === "meta"}
          sq={sq}
        />
        <ProviderCard
          title="Google Ads"
          icon={<GoogleIcon />}
          resultLabel={sq ? "Konvertime" : "Conversions"}
          data={google.data}
          isLoading={google.isLoading}
          connected={googleConnected}
          onSync={() => sync.mutate("google")}
          syncing={syncingProvider === "google"}
          sq={sq}
        />
      </div>
    </div>
  );
};
