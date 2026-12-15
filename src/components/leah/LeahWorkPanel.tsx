import { useEffect, useRef, useState } from "react";
import { StudioProjectList } from "./studio/StudioProjectList";
import { listStudioProjects, type StudioSummary } from "./studio/studioProjects";
import { AppWindow, ArrowLeft, ExternalLink, FileText, FileUp, Globe, LayoutTemplate, LibraryBig, Loader2, PanelRight, Plug, Plus, Presentation, Sheet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useTr } from "@/lib/uiSq";
import { PANEL_FRAME_NAME, closePanelPage, openPanelPage, toggleWorkPanel, useLayoutPanels } from "@/lib/layoutPanels";
import { LeahAnnotator } from "@/components/leah/LeahAnnotator";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type LeahPanelResult = { id: string; path: string; kind: "image" | "video" | "voice"; label: string };
export type LeahPanelImage = LeahPanelResult;
export type LeahOutputKind = "page" | "document" | "presentation" | "spreadsheet" | "site";

type Props = {
  results: LeahPanelResult[];
  /** Adds a written correction (with the time in a video or voice) to the message being written. */
  onNote: (text: string) => void;
  workspaceId?: string;
  latestText: string | null;
  attachmentNames: string[];
  onAttach: (file: File) => Promise<void> | void;
};

const OUTPUTS: { kind: LeahOutputKind; label: string; icon: typeof FileText }[] = [
  { kind: "page", label: "Create page", icon: LayoutTemplate },
  { kind: "document", label: "Create document", icon: FileText },
  { kind: "presentation", label: "Create presentation", icon: Presentation },
  { kind: "spreadsheet", label: "Create spreadsheet", icon: Sheet },
  { kind: "site", label: "Create site", icon: AppWindow },
];

const sectionTitle = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

/** The two "+" menus (create a result, add a source). They sit in the top row of the LEAH page. */
export function LeahCreateMenus({ onCreate, onPickFiles }: { onCreate: (kind: LeahOutputKind) => void; onPickFiles: (files: File[]) => void | Promise<void> }) {
  const tr = useTr();
  const fileInput = useRef<HTMLInputElement>(null);
  const { panelOpen } = useLayoutPanels();
  const trigger = "inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <div className="flex shrink-0 items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={trigger} aria-label={tr("Create a result")}><Plus className="h-4 w-4" />{tr("Results")}</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {OUTPUTS.map(({ kind, label, icon: Icon }) => (
            <DropdownMenuItem key={kind} onClick={() => onCreate(kind)}><Icon className="mr-2 h-4 w-4" />{tr(label)}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={trigger} aria-label={tr("Add a source")}><Plus className="h-4 w-4" />{tr("Sources")}</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onClick={() => fileInput.current?.click()}><FileUp className="mr-2 h-4 w-4" />{tr("Add photos and files")}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => openPanelPage("/knowledge-base")}><LibraryBig className="mr-2 h-4 w-4" />{tr("Add from library")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" onClick={toggleWorkPanel} aria-pressed={panelOpen} className={`${trigger} w-8 justify-center px-0 ${panelOpen ? "bg-muted text-foreground" : ""}`} aria-label={panelOpen ? tr("Hide work panel") : tr("Show work panel")} title={panelOpen ? tr("Hide work panel") : tr("Show work panel")}><PanelRight className="h-4 w-4" /></button>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept=".pdf,.txt,.md,.json,image/png,image/jpeg,image/webp"
        className="sr-only"
        onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void onPickFiles(files); }}
      />
    </div>
  );
}

/** A video or a voice with a note box: the note carries the second it refers to, so LEAH knows what to change and where. */
function TimedNote({ kind, src, label, onNote }: { kind: "video" | "voice"; src: string; label: string; onNote: (text: string) => void }) {
  const tr = useTr();
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [seconds, setSeconds] = useState(0);
  const [note, setNote] = useState("");
  const stamp = `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  const track = () => setSeconds(media.current?.currentTime ?? 0);
  const send = () => {
    const text = note.trim();
    if (!text) return;
    onNote(`[${label} · ${stamp}] ${text}`);
    setNote("");
  };
  const handlers = { onTimeUpdate: track, onPause: track, onSeeked: track };
  return (
    <div className="space-y-2">
      {kind === "video"
        ? <video ref={media} src={src} controls className="max-h-[360px] w-full rounded-lg bg-black" {...handlers} />
        : <audio ref={media} src={src} controls className="w-full" {...handlers} />}
      <label className="block text-xs text-muted-foreground">{tr("What should change at")} {stamp}?
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} className="mt-1 block w-full rounded-md border bg-background px-2 py-1 text-sm text-foreground" placeholder={tr("Pause at the moment, then write the change.")} />
      </label>
      <button type="button" disabled={!note.trim()} onClick={send} className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-40">{tr("Add note to the chat")}</button>
    </div>
  );
}

/** The right-hand area of LEAH: results (create + the latest ones) and sources. */
export function LeahWorkPanel({ results, onNote, latestText, attachmentNames, onAttach, workspaceId }: Props) {
  const tr = useTr();
  const { panelPage, panelOpen } = useLayoutPanels();
  const [projects, setProjects] = useState<{ workspace: string; rows: StudioSummary[] } | null>(null);
  useEffect(() => {
    if (!workspaceId || !panelOpen) return;
    let active = true;
    void listStudioProjects(workspaceId).then((rows) => { if (active) setProjects({ workspace: workspaceId, rows }); })
      .catch(() => { if (active) setProjects(null); });
    return () => { active = false; };
  }, [workspaceId, panelOpen]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const selected = results.find((result) => result.id === selectedId) ?? results[results.length - 1] ?? null;
  // A new result takes the place of the one shown before.
  const resultCount = results.length;
  useEffect(() => { setSelectedId(null); }, [resultCount]);

  useEffect(() => {
    setUrl(null);
    if (!selected) return;
    let alive = true;
    void supabase.storage.from("leah-attachments").createSignedUrl(selected.path, 3600).then(({ data }) => {
      if (alive) setUrl(data?.signedUrl ?? null);
    });
    return () => { alive = false; };
  }, [selected?.path]);

  if (panelPage) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
          <button type="button" onClick={closePanelPage} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" />{tr("Back to results")}</button>
          <a href={panelPage} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"><ExternalLink className="h-3.5 w-3.5" />{tr("Open in a full page")}</a>
        </div>
        <iframe key={panelPage} name={PANEL_FRAME_NAME} src={panelPage} title={panelPage} className="min-h-0 w-full flex-1 border-0 bg-background" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto p-4">
      <section className="space-y-2 border-b pb-4">
        <button type="button" onClick={() => openPanelPage("/leah/studio")} className="flex items-center gap-2 text-sm font-semibold text-primary hover:underline"><LibraryBig className="size-4" /> LEAH Studio</button>
        {projects?.workspace === workspaceId && projects && <StudioProjectList small rows={projects.rows} />}
        <button type="button" onClick={() => openPanelPage("/leah/materiale")} className="text-xs underline">{tr("Search public media")}</button>
      </section>
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className={sectionTitle}>{tr("Results")}</h2>
        </div>
        {results.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1" role="listbox" aria-label={tr("Generated results")}>
            {results.map((result) => (
              <button key={result.id} type="button" role="option" aria-selected={result.id === selected?.id} onClick={() => setSelectedId(result.id)} className={`shrink-0 rounded-md border px-2 py-1 text-xs ${result.id === selected?.id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}>
                {result.label}
              </button>
            ))}
          </div>
        )}
        {selected
          ? !url ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            : selected.kind === "image" ? <LeahAnnotator src={url} onAttach={onAttach} />
            : <TimedNote key={selected.id} kind={selected.kind} src={url} label={selected.label} onNote={onNote} />
          : <p className="text-sm text-muted-foreground">{tr("Create a result with + or ask LEAH for an image, video or voice. Results appear here so you can mark them up.")}</p>}
        {latestText && (
          <div>
            <h3 className="mb-1 mt-2 text-xs font-medium text-muted-foreground">{tr("Latest answer")}</h3>
            <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border bg-muted/20 p-3 text-sm">{latestText}</div>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className={sectionTitle}>{tr("Sources")}</h2>
        </div>
        <button type="button" onClick={() => openPanelPage("/sources?type=website")} className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left text-sm hover:bg-muted"><Globe className="h-4 w-4 text-muted-foreground" />{tr("Web search")}</button>
        {attachmentNames.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground" aria-label={tr("Files ready for the next request")}>
            {attachmentNames.map((name, i) => <li key={`${name}-${i}`} className="truncate rounded border px-2 py-1">{name}</li>)}
          </ul>
        )}
      </section>
    </div>
  );
}
