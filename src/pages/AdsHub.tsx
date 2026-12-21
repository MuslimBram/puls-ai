import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Megaphone, Plug, ShieldCheck } from "lucide-react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { AdsSpendWidget } from "@/components/dashboard/AdsSpendWidget";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function AdsHub() {
  const { t } = useTranslation();
  return (
    <DashboardLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("adsHub.eyebrow")}</p>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold">
            <Megaphone className="h-6 w-6 text-primary" /> {t("adsHub.title")}
            <Badge variant="outline">Meta · Google</Badge>
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("adsHub.tagline")}</p>
        </div>

        <AdsSpendWidget />

        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader><CardTitle className="text-base">{t("adsHub.connect.title")}</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              <p>{t("adsHub.connect.body")}</p>
              <Button asChild size="sm" variant="outline">
                <Link to="/connections"><Plug className="mr-1 h-4 w-4" /> {t("adsHub.connect.cta")}</Link>
              </Button>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">{t("adsHub.managed.title")}</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              <p>{t("adsHub.managed.body")}</p>
              <Button asChild size="sm">
                <Link to="/support?request=ads">{t("adsHub.managed.cta")}</Link>
              </Button>
            </CardContent>
          </Card>
        </div>

        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {t("adsHub.billing")}
        </p>
      </div>
    </DashboardLayout>
  );
}
