import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Radar, CalendarPlus, Loader2 } from "lucide-react";
import { useTr } from "@/lib/uiSq";
import {
  readPlacement,
  useAddSuggestionToCalendar,
  useAIScannerRuns,
  useScannerPostSuggestions,
} from "@/hooks/useAIScanner";
import { PostPlacement } from "./PostPlacement";

const STATUS_LABEL: Record<string, string> = {
  completed: "Completed",
  partial: "Partially completed",
  skipped: "Nothing to scan yet",
  failed: "Failed",
  running: "Running",
};

/** Paneli i AI Scanner brenda kalendarit: kalimi i fundit, çfarë kërkon audienca, postime me ku/kur. */
export function ScannerCalendarPanel() {
  const tr = useTr();
  const { data: runs, isLoading: runsLoading } = useAIScannerRuns();
  const { data: suggestions } = useScannerPostSuggestions();
  const addToCalendar = useAddSuggestionToCalendar();

  const last = runs?.[0];
  const placed = (suggestions ?? []).filter((a) => readPlacement(a));
  const demand = last?.findings?.audience_demand ?? [];

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Radar className="h-4 w-4" /> {tr("AI Scanner")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {runsLoading ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : !last ? (
          <p className="text-sm text-muted-foreground">
            {tr("The scanner has not run for this business yet. It runs automatically according to your plan.")}
          </p>
        ) : (
          <div className="space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={last.status === "failed" ? "destructive" : "secondary"}>
                {tr(STATUS_LABEL[last.status] ?? last.status)}
              </Badge>
              <span className="text-muted-foreground">
                {tr("Last scan")}: {new Date(last.started_at).toLocaleString()}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {last.sources_scanned} {tr("pages")} · {last.competitors_scanned} {tr("competitors")} ·{" "}
              {last.messages_analyzed} {tr("audience messages")} · {last.suggestions_created} {tr("suggested posts")}
            </p>
            {(last.findings?.notes ?? []).map((n, i) => (
              <p key={i} className="text-xs text-muted-foreground">{n}</p>
            ))}
          </div>
        )}

        {demand.length > 0 && (
          <div>
            <p className="text-sm font-medium mb-1">{tr("What your audience asks for")}</p>
            <ul className="space-y-1">
              {demand.slice(0, 5).map((d, i) => (
                <li key={i} className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{d.topic}</span>
                  {typeof d.mentions === "number" && d.mentions > 0 ? ` (${d.mentions})` : ""} — {d.summary}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-3">
          <p className="text-sm font-medium">{tr("Suggested posts: where and when")}</p>
          {placed.length === 0 ? (
            <p className="text-xs text-muted-foreground">{tr("No suggested posts waiting.")}</p>
          ) : (
            placed.slice(0, 6).map((a) => {
              const placement = readPlacement(a)!;
              return (
                <div key={a.id} className="rounded-md border border-dashed border-border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{a.title}</p>
                      <p className="text-xs text-muted-foreground line-clamp-2">{placement.caption || a.description}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => addToCalendar.mutate(a)}
                      disabled={addToCalendar.isPending}
                    >
                      <CalendarPlus className="h-4 w-4 mr-1" /> {tr("Add to calendar")}
                    </Button>
                  </div>
                  <PostPlacement placement={placement} />
                </div>
              );
            })
          )}
        </div>
      </CardContent>
    </Card>
  );
}
