import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useDeepAnalytics } from "@/hooks/useDeepAnalytics";
import { useConversionTracking } from "@/hooks/useConversionTracking";
import { useSq } from "@/lib/uiSq";
import { Link } from "react-router-dom";
import { DollarSign, Lightbulb, TrendingUp, Zap } from "lucide-react";

interface Opportunity {
  key: string;
  title: string;
  description: string;
  action: string;
  href: string;
  priority: "high" | "medium" | "low";
}

// Titujt anglisht që analitika i ka regjistruar gjithmonë.
const TRACK_TITLE: Record<string, string> = {
  "hot-leads": "Follow up on hot leads",
  "response-time": "Speed up response time",
  "failed-automations": "Fix failing automations",
  "lead-scoring": "Enable AI lead scoring",
  broadcast: "Scale with broadcast campaigns",
};

const PRIORITY_SQ = { high: "e lartë", medium: "mesatare", low: "e ulët" } as const;

export const RevenueOpportunities = () => {
  const metrics = useDeepAnalytics("7d");
  const { track } = useConversionTracking();
  const sq = useSq();
  const L = (en: string, al: string) => (sq ? al : en);

  const opportunities: Opportunity[] = [];

  if (metrics.hotLeads > 0) {
    opportunities.push({
      key: "hot-leads",
      title: L("Follow up on hot leads", "Ndiqni lead-et e nxehtë"),
      description: L(
        `${metrics.hotLeads} high-intent leads haven't been contacted. Estimated pipeline: $${metrics.predictedPipelineValue.toLocaleString()}.`,
        `${metrics.hotLeads} lead-e me interes të lartë nuk janë kontaktuar. Vlera e vlerësuar: $${metrics.predictedPipelineValue.toLocaleString()}.`,
      ),
      action: L("View leads", "Shiko lead-et"),
      href: "/leads",
      priority: "high",
    });
  }

  if (metrics.avgResponseMin > 30) {
    // Pa shifra të pambështetura: tregojmë vetëm kohën e matur.
    opportunities.push({
      key: "response-time",
      title: L("Speed up response time", "Përshpejtoni përgjigjet"),
      description: L(
        `Average first response is ${Math.round(metrics.avgResponseMin)} minutes. Reply to waiting conversations first.`,
        `Përgjigja e parë mesatare është ${Math.round(metrics.avgResponseMin)} minuta. Nisni me bisedat që presin.`,
      ),
      action: L("Open inbox", "Hap inbox-in"),
      href: "/inbox",
      priority: "high",
    });
  }

  if (metrics.autoFailed > 0) {
    opportunities.push({
      key: "failed-automations",
      title: L("Fix failing automations", "Rregulloni automatizimet që dështojnë"),
      description: L(
        `${metrics.autoFailed} automations failed this week, potentially missing follow-up opportunities.`,
        `${metrics.autoFailed} automatizime dështuan këtë javë dhe mund të humbasin follow-up-e.`,
      ),
      action: L("Check automations", "Kontrollo automatizimet"),
      href: "/automations",
      priority: "medium",
    });
  }

  if (metrics.totalLeads > 5 && metrics.scoredLeadCoverage < 50) {
    opportunities.push({
      key: "lead-scoring",
      title: L("Enable AI lead scoring", "Aktivizoni vlerësimin e lead-eve me AI"),
      description: L(
        `Only ${metrics.scoredLeadCoverage}% of leads are scored. Full scoring helps prioritize the best opportunities.`,
        `Vetëm ${metrics.scoredLeadCoverage}% e lead-eve janë vlerësuar. Vlerësimi i plotë ndihmon të zgjidhni mundësitë më të mira.`,
      ),
      action: L("View analytics", "Shiko analitikën"),
      href: "/analytics",
      priority: "medium",
    });
  }

  // Contextual upgrade suggestions
  if (metrics.totalLeads > 20) {
    opportunities.push({
      key: "broadcast",
      title: L("Scale with broadcast campaigns", "Rrituni me fushata masive"),
      description: L(
        "Your lead volume supports broadcast outreach. Upgrade to run targeted campaigns at scale.",
        "Numri i lead-eve ju lejon fushata masive. Kaloni në një plan më të lartë për fushata të synuara.",
      ),
      action: L("Explore plans", "Shiko planet"),
      href: "/pricing",
      priority: "low",
    });
  }

  if (opportunities.length === 0) return null;

  const priorityOrder = { high: 0, medium: 1, low: 2 };
  opportunities.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);

  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <DollarSign className="h-4 w-4 text-primary" />
          {L("Revenue Opportunities", "Mundësi të ardhurash")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {opportunities.slice(0, 4).map((opp) => (
          <div key={opp.key} className="rounded-lg border border-border/60 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                {opp.priority === "high" ? (
                  <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                ) : opp.priority === "medium" ? (
                  <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-yellow-600" />
                ) : (
                  <Zap className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                )}
                <div>
                  <p className="text-sm font-medium text-foreground">{opp.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{opp.description}</p>
                </div>
              </div>
              <Badge
                variant={opp.priority === "high" ? "default" : "secondary"}
                className="shrink-0 text-[10px]"
              >
                {sq ? PRIORITY_SQ[opp.priority] : opp.priority}
              </Badge>
            </div>
            <Link
              to={opp.href}
              onClick={() => track("suggestion_accepted", { title: TRACK_TITLE[opp.key] ?? opp.key })}
            >
              <Button size="sm" variant="ghost" className="mt-2 h-7 px-0 text-xs text-primary">
                {opp.action} →
              </Button>
            </Link>
          </div>
        ))}
      </CardContent>
    </Card>
  );
};
