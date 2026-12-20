import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CalendarDays, History, Lock, Repeat2, Sparkles, Zap } from "lucide-react";
import { PublicShell } from "@/components/public/PublicShell";
import { Seo } from "@/components/Seo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";

export default function HookStudioPublic() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const features = [
    { icon: Zap, title: t("hookStudio.featureHooksTitle"), desc: t("hookStudio.featureHooksDesc") },
    { icon: CalendarDays, title: t("hookStudio.featureCalendarTitle"), desc: t("hookStudio.featureCalendarDesc") },
    { icon: Repeat2, title: t("hookStudio.featureCompetitorTitle"), desc: t("hookStudio.featureCompetitorDesc") },
    { icon: History, title: t("hookStudio.featureHistoryTitle"), desc: t("hookStudio.featureHistoryDesc") },
  ];

  const start = () => navigate(user ? "/hook-studio" : "/register?source=hook-studio");

  return (
    <PublicShell>
      <Seo title={`${t("hookStudio.name")} | Pulse AI`} description={t("hookStudio.tagline")} />
      <section className="mx-auto max-w-5xl px-4 pb-12 pt-16 text-center">
        <Badge className="mb-4 bg-emerald-600 text-white hover:bg-emerald-600">
          <Sparkles className="mr-1 h-3.5 w-3.5" />
          {t("badge.free", "Falas")}
        </Badge>
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">{t("hookStudio.heroTitle")}</h1>
        <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground">{t("hookStudio.heroDesc")}</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Button size="lg" onClick={start}>
            {user ? t("hookStudio.open") : t("hookStudio.start")}
          </Button>
          {!user && (
            <Button size="lg" variant="outline" onClick={() => navigate("/login?source=hook-studio")}>
              {t("hookStudio.signIn")}
            </Button>
          )}
        </div>
      </section>

      <section className="mx-auto grid max-w-5xl gap-4 px-4 pb-10 sm:grid-cols-2">
        {features.map(({ icon: Icon, title, desc }) => (
          <Card key={title}>
            <CardContent className="flex gap-4 p-6">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                <Icon className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h2 className="font-semibold">{title}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{desc}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </section>

      <section className="mx-auto max-w-3xl px-4 pb-16">
        <p className="flex items-start justify-center gap-2 text-center text-sm text-muted-foreground">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          {t("hookStudio.privacyNote")}
        </p>
      </section>
    </PublicShell>
  );
}
