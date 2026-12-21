import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  BarChart3, CheckCircle2, ExternalLink, Globe2, KeyRound, Link2, Loader2, Search, ShieldCheck, Sparkles, Trash2, TrendingUp,
} from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { useExternalIntegrations } from "@/hooks/useExternalIntegrations";
import { EXTERNAL_INTEGRATIONS } from "@/integrations/external/registry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const DEF = EXTERNAL_INTEGRATIONS.find((d) => d.key === "openseo")!;
const FEATURES = [
  { key: "keywords", icon: Search },
  { key: "ranks", icon: TrendingUp },
  { key: "backlinks", icon: Link2 },
  { key: "audit", icon: BarChart3 },
  { key: "aiVisibility", icon: Sparkles },
  { key: "local", icon: Globe2 },
] as const;

export default function OpenSeoPackage() {
  const { t } = useTranslation();
  const { integrations, isLoading, upsertIntegration, deleteIntegration } = useExternalIntegrations();
  const [apiKey, setApiKey] = useState("");
  const connected = integrations.find((i) => i.integration_key === "openseo");

  const save = () =>
    upsertIntegration.mutate(
      {
        integration_key: DEF.key,
        integration_name: DEF.name,
        category: DEF.category,
        description: DEF.description,
        credentials: { api_key: apiKey.trim() },
        config: DEF.defaultConfig,
        status: "connected",
        is_enabled: true,
        rate_limit_per_hour: DEF.rateLimitPerHour,
        min_scan_interval_minutes: DEF.minScanIntervalMinutes,
      },
      { onSuccess: () => setApiKey("") },
    );

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("openSeo.eyebrow")}</p>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold">
            <Search className="h-6 w-6 text-primary" /> OpenSEO
            <Badge variant="outline">{t("openSeo.badge")}</Badge>
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("openSeo.tagline")}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ key, icon: Icon }) => (
            <Card key={key}>
              <CardContent className="space-y-1 py-4">
                <Icon className="h-5 w-5 text-primary" />
                <p className="font-medium">{t(`openSeo.features.${key}.title`)}</p>
                <p className="text-xs text-muted-foreground">{t(`openSeo.features.${key}.body`)}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader><CardTitle className="text-base">{t("openSeo.pricing.title")}</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>{t("openSeo.pricing.body")}</p>
            <p>{t("openSeo.pricing.freeTip")} <Link to="/seo-pulse" className="text-primary underline">SEO Pulse</Link>.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><KeyRound className="h-4 w-4" /> {t("openSeo.connect.title")}</CardTitle></CardHeader>
          <CardContent className="space-y-4 text-sm">
            {isLoading ? (
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            ) : connected ? (
              <div className="flex flex-wrap items-center gap-3">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <span className="font-medium">{t("openSeo.connect.connected")}</span>
                <Button variant="ghost" size="sm" className="ml-auto" onClick={() => deleteIntegration.mutate(connected.id)} disabled={deleteIntegration.isPending}>
                  <Trash2 className="mr-1 h-4 w-4" /> {t("openSeo.connect.remove")}
                </Button>
              </div>
            ) : (
              <>
                <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                  <li>{t("openSeo.connect.step1")}</li>
                  <li>{t("openSeo.connect.step2")}</li>
                  <li>{t("openSeo.connect.step3")}</li>
                </ol>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="flex-1">
                    <Label htmlFor="openseo-key" className="sr-only">API key</Label>
                    <Input id="openseo-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="oseo_..." />
                  </div>
                  <Button onClick={save} disabled={apiKey.trim().length < 8 || upsertIntegration.isPending}>
                    {upsertIntegration.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                    {t("openSeo.connect.save")}
                  </Button>
                </div>
              </>
            )}
            <div className="flex flex-wrap gap-3 pt-1">
              <a className="inline-flex items-center gap-1 text-primary underline" href="https://openseo.so" target="_blank" rel="noreferrer">
                openseo.so <ExternalLink className="h-3 w-3" />
              </a>
              <a className="inline-flex items-center gap-1 text-primary underline" href={DEF.helpUrl} target="_blank" rel="noreferrer">
                {t("openSeo.connect.docs")} <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </CardContent>
        </Card>

        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {t("openSeo.disclaimer")}
        </p>
      </div>
    </DashboardLayout>
  );
}
