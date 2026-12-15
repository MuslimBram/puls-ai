import { Link } from "react-router-dom";
import { Boxes, Clapperboard, Globe2, Image, LayoutGrid, Smartphone } from "lucide-react";
import { studioLabels, type StudioKind, type StudioSummary } from "./studioProjects";
import { useTr } from "@/lib/uiSq";

const icons = { website: Globe2, webapp: LayoutGrid, app: Smartphone, video: Clapperboard, photo: Image, model: Boxes };

export function StudioProjectList({ rows, activeId, small = false, keepDraft = false }: { rows: StudioSummary[]; activeId?: string; small?: boolean; keepDraft?: boolean }) {
  const tr = useTr();
  if (!rows.length) return <p className="text-sm text-muted-foreground">{tr("There are no saved projects yet.")}</p>;
  return <ul className="space-y-1" aria-label={tr("Saved projects")}>
    {rows.slice(0, small ? 6 : 60).map((row) => {
      const Icon = icons[row.kind] ?? LayoutGrid;
      return <li key={row.id}>
        <Link to={`/leah/studio?project=${row.id}`} aria-current={activeId === row.id ? "page" : undefined}
          onClick={(event) => { if (keepDraft && activeId !== row.id && !window.confirm(tr("Leave without saving the changes?"))) event.preventDefault(); }}
          className={`flex items-center gap-2 rounded-md p-2 text-sm hover:bg-muted ${activeId === row.id ? "bg-muted font-semibold" : ""}`}>
          <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0"><span className="block truncate">{row.title}</span><span className="block text-[11px] text-muted-foreground">{tr(studioLabels[row.kind])} · v{row.version}</span></span>
        </Link>
      </li>;
    })}
  </ul>;
}
