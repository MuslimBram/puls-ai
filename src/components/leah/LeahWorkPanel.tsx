import { useEffect, useRef, useState } from "react";
import { AppWindow, ArrowLeft, ExternalLink, FileText, FileUp, Globe, LayoutTemplate, LibraryBig, Loader2, PanelRight, Plug, Plus, Presentation, Search, Sheet, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useTr } from "@/lib/uiSq";
import { PANEL_FRAME_NAME, closePanelPage, openPanelPage, toggleWorkPanel, useLayoutPanels } from "@/lib/layoutPanels";
import { LeahAnnotator } from "@/components/leah/LeahAnnotator";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type LeahPanelImage = { id: string; path: string; label: string };
export type LeahPanelMedia = { id: string; path: string; kind: "video" | "voice"; label: string };
export type LeahPublicItem = { id: string; source: string; kind: "photo" | "video" | "audio"; title: string; thumb: string; url: string; page: string; license: string; creator: string };
export type LeahPublicKind = "photo" | "video" | "greenscreen" | "audio";
export type LeahOutputKind = "page" | "document" | "presentation" | "spreadsheet" | "site";

type Props = {
  images: LeahPanelImage[];
  media: LeahPanelMedia[];
  references: LeahPublicItem[];
  onSearch: (q: string, kind: LeahPublicKind) => Promise<{ items: LeahPublicItem[]; notes: string[] }>;
  onAddReference: (item: LeahPublicItem) => void;
  onRemoveReference: (id: string) => void;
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

/** A generated video or voice recording shown beside the chat. */
function PanelMedia({ item }: { item: LeahPanelMedia }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void supabase.storage.from("leah-attachments").createSignedUrl(item.path, 3600).then(({ data }) => { if (alive) setUrl(data?.signedUrl ?? null); });
    return () => { alive = false; };
  }, [item.path]);
  if (!url) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />;
  return item.kind === "video" ? <video src={url} controls className="w-full rounded-lg" /> : <audio src={url} controls className="w-full" />;
}

/** Search for public material (free to reuse) and keep what helps as a reference for LEAH. */
function PublicSearch({ references, onSearch, onAddReference, onRemoveReference }: Pick<Props, "references" | "onSearch" | "onAddReference" | "onRemoveReference">) {
  const tr = useTr();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<LeahPublicKind>("photo");
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<LeahPublicItem[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const kinds: { id: LeahPublicKind; label: string }[] = [{ id: "photo", label: "Photos" }, { id: "video", label: "Videos" }, { id: "greenscreen", label: "Green screen" }, { id: "audio", label: "Sounds" }];
  const run = async () => {
    if (q.trim().length < 2 || busy) return;
    setBusy(true);
    try { const r = await onSearch(q.trim(), kind); setItems(r.items); setNotes(r.notes); } catch { setItems([]); setNotes(["source_unavailable"]); } finally { setBusy(false); }
  };
  const chosen = new Set(references.map((r) => r.id));
  return (
    <div className="space-y-2 rounded-lg border p-2">
      <div className="flex gap-1">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void run(); }} placeholder={tr("Search public photos, videos, sounds")} className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" />
        <button type="button" onClick={() => void run()} disabled={busy || q.trim().length < 2} className="inline-flex h-8 w-8 items-center justify-center rounded-md border hover:bg-muted disabled:opacity-50" aria-label={tr("Search")}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}</button>
      </div>
      <div className="flex flex-wrap gap-1">
        {kinds.map((k) => <button key={k.id} type="button" onClick={() => setKind(k.id)} aria-pressed={kind === k.id} className={`rounded-md border px-2 py-0.5 text-[11px] ${kind === k.id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}>{tr(k.label)}</button>)}
      </div>
      <p className="text-[11px] text-muted-foreground">{tr("Only public material: public domain, CC0 and CC BY. Add what helps as a reference; LEAH uses its title, licence and creator, not extra tokens for the file.")}</p>
      {references.length > 0 && (
        <ul className="space-y-1" aria-label={tr("References for the next request")}>
          {references.map((r) => <li key={r.id} className="flex items-center gap-1 rounded border px-2 py-1 text-xs"><span className="min-w-0 flex-1 truncate">{r.title}</span><button type="button" onClick={() => onRemoveReference(r.id)} aria-label={tr("Remove")} className="text-muted-foreground hover:text-foreground"><X className="h-3 w-3" /></button></li>)}
        </ul>
      )}
      {notes.includes("stock_video_keys_missing") && (kind === "video" || kind === "greenscreen") && <p className="text-[11px] text-amber-600">{tr("Stock videos and green screens need the Pexels or Pixabay key in Pulse AI. Until then only Wikimedia Commons videos are searched.")}</p>}
      {notes.includes("source_unavailable") && items?.length === 0 && <p className="text-[11px] text-amber-600">{tr("The source is busy. Try again in a moment.")}</p>}
      {items && items.length === 0 && !notes.includes("source_unavailable") && <p className="text-xs text-muted-foreground">{tr("Nothing found. Try other words.")}</p>}
      {items && items.length > 0 && (
        <ul className="grid grid-cols-2 gap-2">
          {items.map((item) => (
            <li key={item.id} className="overflow-hidden rounded-md border text-[11px]">
              {item.thumb ? <img src={item.thumb} alt={item.title} loading="lazy" className="h-20 w-full object-cover" /> : <div className="flex h-20 items-center justify-center bg-muted text-muted-foreground">{item.kind}</div>}
              <div className="space-y-1 p-1.5">
                <p className="line-clamp-2 font-medium">{item.title}</p>
                <p className="truncate text-muted-foreground">{item.license}{item.creator ? ` · ${item.creator}` : ""}</p>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => onAddReference(item)} disabled={chosen.has(item.id)} className="rounded border px-1.5 py-0.5 hover:bg-muted disabled:opacity-50">{chosen.has(item.id) ? tr("Added") : tr("Use as reference")}</button>
                  <a href={item.page} target="_blank" rel="noreferrer" className="ml-auto text-muted-foreground hover:text-foreground" aria-label={tr("Open source")}><ExternalLink className="h-3 w-3" /></a>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The right-hand area of LEAH: results (create + the latest ones) and sources. */
export function LeahWorkPanel({ images, media, references, onSearch, onAddReference, onRemoveReference, latestText, attachmentNames, onAttach }: Props) {
  const tr = useTr();
  const { panelPage } = useLayoutPanels();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const selected = images.find((image) => image.id === selectedId) ?? images[images.length - 1] ?? null;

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
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className={sectionTitle}>{tr("Results")}</h2>
        </div>
        {images.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1" role="listbox" aria-label={tr("Generated images")}>
            {images.map((image) => (
              <button key={image.id} type="button" role="option" aria-selected={image.id === selected?.id} onClick={() => setSelectedId(image.id)} className={`shrink-0 rounded-md border px-2 py-1 text-xs ${image.id === selected?.id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}>
                {image.label}
              </button>
            ))}
          </div>
        )}
        {selected
          ? url ? <LeahAnnotator src={url} onAttach={onAttach} /> : <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          : <p className="text-sm text-muted-foreground">{tr("Create a result with + or ask LEAH for an image. Images appear here so you can mark them up.")}</p>}
        {media.length > 0 && (
          <div className="space-y-3">
            {[...media].reverse().map((item) => (
              <div key={item.id} className="space-y-1">
                <h3 className="text-xs font-medium text-muted-foreground">{item.label}</h3>
                <PanelMedia item={item} />
              </div>
            ))}
          </div>
        )}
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
        <PublicSearch references={references} onSearch={onSearch} onAddReference={onAddReference} onRemoveReference={onRemoveReference} />
        {attachmentNames.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground" aria-label={tr("Files ready for the next request")}>
            {attachmentNames.map((name, i) => <li key={`${name}-${i}`} className="truncate rounded border px-2 py-1">{name}</li>)}
          </ul>
        )}
      </section>
    </div>
  );
}
