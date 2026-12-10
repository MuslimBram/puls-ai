import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { trNow } from "@/lib/uiSq";
import { Badge } from "@/components/ui/badge";
import { useIndustryPacks, useIndustryPackMetrics } from "@/hooks/useIndustryPacks";
import { Briefcase, TrendingUp } from "lucide-react";

/**
 * Renders KPI widget placeholders for every installed industry pack.
 * Each pack ships a list of widget descriptors (key/title/metric).
 * Metric keys (leads_7d, leads_total, threads_7d, threads_total) resolve to live
 * counts through the industry_pack_metrics RPC; unknown keys show "—".
 */
export function IndustryPackWidgets() {
  const { installed } = useIndustryPacks();
  const { data: metrics } = useIndustryPackMetrics();

  if (!installed.length) return null;

  return (
    <div className="space-y-4">
      {installed.map((inst) => {
        const pack = inst.industry_packs;
        const widgets =
          (pack?.contents?.widgets as { key: string; title: string; metric: string }[] | undefined) ?? [];
        if (!pack || !widgets.length) return null;

        return (
          <div key={inst.id}>
            <div className="flex items-center gap-2 mb-2 text-sm font-medium">
              <Briefcase className="h-4 w-4 text-primary" />
              {pack.name}
              <Badge variant="secondary" className="text-[10px]">{trNow("Industry Pack")}</Badge>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {widgets.map((w) => (
                <Card key={w.key}>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-xs text-muted-foreground font-medium">
                      {w.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-semibold flex items-baseline gap-2">
                      {metrics && metrics[w.metric] !== undefined ? metrics[w.metric] : "—"}
                      <TrendingUp className="h-3 w-3 text-muted-foreground" />
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate" title={w.metric}>
                      {w.metric}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
