import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { useHealthScores } from "@/hooks/useBusinessInsights";
import { useChurnRisk } from "@/hooks/useChurnRisk";
import { healthFixes } from "@/lib/healthFixes";
import { useSq } from "@/lib/uiSq";
import { Activity, AlertTriangle, ArrowRight, CheckCircle2, Loader2, TrendingDown } from "lucide-react";
import { Link } from "react-router-dom";

const statusConfig = {
  healthy: { icon: CheckCircle2, en: "Healthy", sq: "I shëndetshëm", color: "text-green-600", variant: "default" as const },
  risk: { icon: TrendingDown, en: "At Risk", sq: "Në rrezik", color: "text-yellow-600", variant: "secondary" as const },
  critical: { icon: AlertTriangle, en: "Critical", sq: "Kritik", color: "text-destructive", variant: "destructive" as const },
};

export const RetentionHealthCard = () => {
  const { latest, isLoading, runAnalysis } = useHealthScores();
  const { churnRisk } = useChurnRisk();
  const sq = useSq();
  const L = (en: string, al: string) => (sq ? al : en);

  const score = latest?.overall_score ?? 0;
  const status = score >= 70 ? "healthy" : score >= 40 ? "risk" : "critical";
  const cfg = statusConfig[status];
  const StatusIcon = cfg.icon;
  // Pika më e dobët dhe veprimi konkret për ta ngritur.
  const weakest = healthFixes(latest, sq, 70)[0];

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-8">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  const parts = latest
    ? [
        { en: "Lead Volume", sq: "Volumi i lead-eve", v: latest.lead_volume_score },
        { en: "Channel Activity", sq: "Aktiviteti i kanaleve", v: latest.channel_activity_score },
        { en: "Response Speed", sq: "Shpejtësia e përgjigjes", v: latest.response_speed_score },
        { en: "Automation", sq: "Automatizimi", v: latest.automation_usage_score },
      ]
    : [];

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4 text-primary" />
            {L("Business Health", "Shëndeti i biznesit")}
          </CardTitle>
          <Badge variant={cfg.variant} className="gap-1">
            <StatusIcon className="h-3 w-3" />
            {sq ? cfg.sq : cfg.en}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">{L("Overall Score", "Pikët gjithsej")}</span>
            <span className={`font-semibold ${cfg.color}`}>{score}/100</span>
          </div>
          <Progress value={score} className="h-2" />
        </div>

        {parts.length > 0 && (
          <div className="grid grid-cols-2 gap-2 text-xs">
            {parts.map((p) => (
              <div
                key={p.en}
                className={`rounded-lg border p-2 ${weakest && (sq ? p.sq : p.en) === weakest.label ? "border-yellow-500/50 bg-yellow-500/5" : "border-border/60"}`}
              >
                <p className="text-muted-foreground">{sq ? p.sq : p.en}</p>
                <p className="font-medium text-foreground">{p.v}/100</p>
              </div>
            ))}
          </div>
        )}

        {weakest && (
          <Link
            to={weakest.href}
            className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-xs hover:bg-primary/10"
          >
            <span>
              <span className="font-medium text-foreground">
                {L("Weakest", "Më e dobëta")}: {weakest.label} ({weakest.score}/100)
              </span>
              <span className="block text-muted-foreground">{weakest.action}</span>
            </span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-primary" />
          </Link>
        )}

        {churnRisk && churnRisk.risk_level !== "low" && (
          <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs">
            <p className="font-medium text-destructive">{L("Churn signals detected", "Sinjale largimi")}</p>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              {(churnRisk.signals ?? []).slice(0, 3).map((s, i) => (
                <li key={i}>• {s}</li>
              ))}
            </ul>
          </div>
        )}

        {latest?.suggestions && latest.suggestions.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">{L("AI Suggestions", "Sugjerimet e AI-së")}</p>
            {latest.suggestions.slice(0, 3).map((s, i) => (
              <p key={i} className="text-xs text-foreground">→ {s}</p>
            ))}
          </div>
        )}

        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            className="flex-1 text-xs"
            onClick={() => runAnalysis.mutate(undefined)}
            disabled={runAnalysis.isPending}
          >
            {runAnalysis.isPending ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
            {L("Refresh Analysis", "Rifresko analizën")}
          </Button>
          <Link to="/analytics" className="flex-1">
            <Button size="sm" variant="outline" className="w-full text-xs">
              {L("View Details", "Shiko detajet")}
            </Button>
          </Link>
        </div>
      </CardContent>
    </Card>
  );
};
