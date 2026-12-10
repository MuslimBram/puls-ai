import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useDeepAnalytics } from "@/hooks/useDeepAnalytics";
import { useOnboarding } from "@/hooks/useOnboarding";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { supabase } from "@/integrations/supabase/client";
import { openAiHelp, useSq } from "@/lib/uiSq";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Brain,
  ChevronRight,
  Rocket,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";

type Insight = {
  title: string;
  message: string;
  action: string;
  href: string;
  tone?: "default" | "secondary" | "destructive" | "outline";
};

type NbaLead = {
  id: string;
  source_name: string | null;
  nba_action: string | null;
  nba_reason: string | null;
  nba_confidence: number | null;
};

/**
 * Paneli i AI-së në dashboard. Shfaqet gjithmonë: sugjerimet vijnë nga të dhënat reale
 * (analitika 7-ditore dhe "next best action" i llogaritur për lead-et). AI sugjeron, njeriu vendos.
 */
export const GrowthAssistant = () => {
  const sq = useSq();
  const L = (en: string, al: string) => (sq ? al : en);
  const metrics = useDeepAnalytics("7d");
  const { coachTips, completionScore, isDismissed, reopen } = useOnboarding();
  const { workspace } = useWorkspace();

  const { data: nbaLeads = [] } = useQuery({
    queryKey: ["dashboard-nba-leads", workspace?.id],
    enabled: !!workspace?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leads")
        .select("id, source_name, nba_action, nba_reason, nba_confidence")
        .eq("workspace_id", workspace!.id)
        .eq("is_deleted", false)
        .not("nba_action", "is", null)
        .order("nba_confidence", { ascending: false, nullsFirst: false })
        .limit(3);
      if (error) throw error;
      return (data ?? []) as NbaLead[];
    },
  });

  const insights: Insight[] = [];
  const alerts: Insight[] = [];

  for (const lead of nbaLeads) {
    insights.push({
      title: L(`Next step: ${lead.source_name ?? "lead"}`, `Hapi tjetër: ${lead.source_name ?? "lead"}`),
      message: [lead.nba_action, lead.nba_reason].filter(Boolean).join(" — "),
      action: L("Open lead", "Hap lead-in"),
      href: "/leads",
      tone: "default",
    });
  }

  if (completionScore < 100 && !isDismissed && coachTips.length > 0) {
    const nextTip = coachTips[0];
    insights.push({
      title: L("Finish setup", "Përfundo konfigurimin"),
      message: L(
        `${completionScore}% of your platform is ready. Completing the next setup task will improve AI output quality and lead capture.`,
        `${completionScore}% e platformës është gati. Hapi tjetër i konfigurimit përmirëson përgjigjet e AI-së dhe kapjen e lead-eve.`,
      ),
      action: nextTip.action,
      href: nextTip.href,
      tone: "secondary",
    });
  }

  if (metrics.totalLeads > 0) {
    insights.push({
      title: L("Lead momentum", "Ritmi i lead-eve"),
      message:
        metrics.leadGrowth > 0
          ? L(
              `Lead discovery is up ${metrics.leadGrowth}% this week with ${metrics.totalLeads} active leads in the current window.`,
              `Lead-et e reja janë rritur ${metrics.leadGrowth}% këtë javë, me ${metrics.totalLeads} lead-e aktive.`,
            )
          : L(
              `You captured ${metrics.totalLeads} leads this week. Prioritize the hottest ones to improve conversion speed.`,
              `Kapët ${metrics.totalLeads} lead-e këtë javë. Nisni me më të nxehtët.`,
            ),
      action: L("Review leads", "Shiko lead-et"),
      href: "/leads",
      tone: "default",
    });
  }

  if (metrics.hotLeads > 0 || metrics.predictedPipelineValue > 0) {
    insights.push({
      title: L("Revenue opportunity", "Mundësi të ardhurash"),
      message: L(
        `AI sees ${metrics.hotLeads} hot leads and an estimated pipeline of $${metrics.predictedPipelineValue.toLocaleString()} in the last 7 days.`,
        `AI sheh ${metrics.hotLeads} lead-e të nxehtë dhe një vlerë të vlerësuar prej $${metrics.predictedPipelineValue.toLocaleString()} në 7 ditët e fundit.`,
      ),
      action: L("Open analytics", "Hap analitikën"),
      href: "/analytics",
      tone: "default",
    });
  }

  if (metrics.avgResponseMin > 60) {
    alerts.push({
      title: L("Slow response time", "Përgjigje e ngadaltë"),
      message: L(
        `Average first response time is ${metrics.avgResponseMin} minutes.`,
        `Koha mesatare e përgjigjes së parë është ${metrics.avgResponseMin} minuta.`,
      ),
      action: L("Open inbox", "Hap inbox-in"),
      href: "/inbox",
      tone: "destructive",
    });
  }

  if (metrics.autoFailed > 0) {
    alerts.push({
      title: L("Automation failures", "Automatizime që dështuan"),
      message: L(
        `${metrics.autoFailed} automation run${metrics.autoFailed === 1 ? "" : "s"} failed this week and may be blocking follow-ups or lead routing.`,
        `${metrics.autoFailed} ekzekutime automatizimesh dështuan këtë javë dhe mund të bllokojnë follow-up-et.`,
      ),
      action: L("Check automations", "Kontrollo automatizimet"),
      href: "/automations",
      tone: "destructive",
    });
  }

  if (metrics.scoredLeadCoverage > 0 && metrics.scoredLeadCoverage < 70) {
    alerts.push({
      title: L("Low AI coverage", "Mbulim i ulët nga AI"),
      message: L(
        `Only ${metrics.scoredLeadCoverage}% of recent leads have AI scoring.`,
        `Vetëm ${metrics.scoredLeadCoverage}% e lead-eve të fundit kanë vlerësim nga AI.`,
      ),
      action: L("View executive summary", "Shiko përmbledhjen"),
      href: "/analytics?tab=executive",
      tone: "outline",
    });
  }

  if (metrics.churnScore >= 70) {
    alerts.push({
      title: L("Churn risk detected", "Rrezik largimi"),
      message: L(
        `Retention risk is elevated at ${metrics.churnScore}%. Re-engage inactive customers before demand drops further.`,
        `Rreziku i largimit është ${metrics.churnScore}%. Rikontaktoni klientët joaktivë.`,
      ),
      action: L("Open subscription", "Hap abonimin"),
      href: "/subscription",
      tone: "destructive",
    });
  }

  const visibleInsights = insights.slice(0, 3);
  const visibleAlerts = alerts.slice(0, 2);

  return (
    <Card className="border-primary/10 bg-gradient-to-br from-primary/5 via-background to-accent/5">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-primary" />
              {L("AI Insights", "Sugjerimet e AI-së")}
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              {L(
                "Daily guidance from your leads, response speed, automations and setup. AI suggests — you decide.",
                "Udhëzime ditore nga lead-et, shpejtësia e përgjigjes, automatizimet dhe konfigurimi. AI sugjeron, ju vendosni.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {completionScore < 100 && (
              <Badge variant="secondary" className="text-xs">
                {L("Setup", "Konfigurimi")} {completionScore}%
              </Badge>
            )}
            {metrics.hotLeads > 0 && (
              <Badge variant="default" className="text-xs">
                {metrics.hotLeads} {L("hot leads", "lead-e të nxehtë")}
              </Badge>
            )}
            <Button size="sm" className="h-8 gap-1 text-xs" onClick={openAiHelp}>
              <Bot className="h-3.5 w-3.5" />
              {L("Ask Pulse AI", "Pyet Pulse AI")}
            </Button>
            <Button asChild size="sm" variant="outline" className="h-8 text-xs">
              <Link to="/ai-decisions">{L("AI Advisor", "Këshilltari AI")}</Link>
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-primary" />
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                {L("Insights", "Sugjerime")}
              </p>
            </div>
            {metrics.isLoading ? (
              <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
                {L("Building today's guidance...", "Po përgatiten sugjerimet e sotme...")}
              </div>
            ) : visibleInsights.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card/60 p-4 text-sm text-muted-foreground">
                {L(
                  "No new suggestions today. Ask Pulse AI about your leads, channels or next steps.",
                  "Sot nuk ka sugjerime të reja. Pyetni Pulse AI për lead-et, kanalet ose hapat e radhës.",
                )}
              </div>
            ) : (
              visibleInsights.map((insight) => (
                <div key={insight.title} className="rounded-xl border border-border bg-card/80 p-4 shadow-sm">
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-foreground">{insight.title}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{insight.message}</p>
                    </div>
                    <Badge variant={insight.tone ?? "secondary"} className="shrink-0 text-[10px] uppercase">
                      AI
                    </Badge>
                  </div>
                  <Link to={insight.href}>
                    <Button size="sm" variant="outline" className="mt-1 h-8 gap-1 text-xs">
                      {insight.action}
                      <ArrowRight className="h-3 w-3" />
                    </Button>
                  </Link>
                </div>
              ))
            )}
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-primary" />
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                {L("Alerts", "Sinjalizime")}
              </p>
            </div>
            {visibleAlerts.length > 0 ? (
              visibleAlerts.map((alert) => (
                <div key={alert.title} className="rounded-xl border border-border bg-card/80 p-4 shadow-sm">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center gap-2">
                        <p className="text-sm font-semibold text-foreground">{alert.title}</p>
                        <Badge variant={alert.tone ?? "destructive"} className="text-[10px] uppercase">
                          {L("Attention", "Kujdes")}
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">{alert.message}</p>
                      <Link to={alert.href}>
                        <Button size="sm" variant="ghost" className="mt-2 h-7 px-0 text-xs text-primary hover:text-primary">
                          {alert.action}
                          <ChevronRight className="ml-1 h-3 w-3" />
                        </Button>
                      </Link>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed border-border bg-card/60 p-4">
                <div className="flex items-start gap-3">
                  <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <div>
                    <p className="text-sm font-semibold text-foreground">{L("No urgent blockers", "Asnjë pengesë urgjente")}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {L(
                        "Response and automation signals look stable for the last 7 days.",
                        "Përgjigjet dhe automatizimet duken të qëndrueshme në 7 ditët e fundit.",
                      )}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {isDismissed && completionScore < 100 && (
              <div className="rounded-xl border border-border bg-card/70 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <Rocket className="mt-0.5 h-4 w-4 text-primary" />
                    <div>
                      <p className="text-sm font-semibold text-foreground">{L("Setup wizard hidden", "Udhëzuesi i konfigurimit është fshehur")}</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {L("Reopen the setup flow to complete the remaining steps.", "Rihapeni për të përfunduar hapat që mbeten.")}
                      </p>
                    </div>
                  </div>
                  <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => reopen.mutate()}>
                    {L("Reopen", "Rihap")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
};
