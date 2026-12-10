import { Badge } from "@/components/ui/badge";
import { CalendarClock, MapPin, FileSearch } from "lucide-react";
import { useTr } from "@/lib/uiSq";
import { timeBasisLabel, type PostPlacement as Placement } from "@/hooks/useAIScanner";

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Tregon "ku" dhe "kur" për një postim të sugjeruar nga AI Scanner. */
export function PostPlacement({ placement }: { placement: Placement }) {
  const tr = useTr();
  const past = placement.recommended_at ? new Date(placement.recommended_at) < new Date() : false;
  return (
    <div className="mt-2 space-y-1">
      <div className="flex flex-wrap gap-2">
        <Badge variant="outline" className="gap-1 capitalize">
          <MapPin className="h-3 w-3" />
          {placement.platform ?? tr("Connect a social network first")}
        </Badge>
        <Badge variant={past ? "secondary" : "outline"} className="gap-1">
          <CalendarClock className="h-3 w-3" />
          {placement.recommended_at ? formatWhen(placement.recommended_at) : tr("No recommended time")}
          {past ? ` · ${tr("time has passed")}` : ""}
        </Badge>
        {placement.evidenceCount > 0 && (
          <Badge variant="secondary" className="gap-1">
            <FileSearch className="h-3 w-3" />
            {placement.evidenceCount} {tr("sources from the scan")}
          </Badge>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{timeBasisLabel(placement.time_basis, placement.time_sample_size)}</p>
    </div>
  );
}
