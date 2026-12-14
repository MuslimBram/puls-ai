import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FileText, FileUp, Globe, LibraryBig, Loader2, Plug, Plus, Presentation, Sheet, LayoutTemplate, AppWindow } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { LeahAnnotator } from "@/components/leah/LeahAnnotator";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type LeahPanelImage = { id: string; path: string; label: string };
export type LeahOutputKind = "page" | "document" | "presentation" | "spreadsheet" | "site";

type Props = {
  images: LeahPanelImage[];
  latestText: string | null;
  attachmentNames: string[];
  onAttach: (file: File) => Promise<void> | void;
  /** Starts a chat request for a new result (page, document, ...). */
  onCreate: (kind: LeahOutputKind) => void;
  /** Files picked as sources for the next request. */
  onPickFiles: (files: File[]) => Promise<void> | void;
};

const OUTPUTS: { kind: LeahOutputKind; label: string; icon: typeof FileText }[] = [
  { kind: "page", label: "Krijo faqe", icon: LayoutTemplate },
  { kind: "document", label: "Krijo dokument", icon: FileText },
  { kind: "presentation", label: "Krijo prezantim", icon: Presentation },
  { kind: "spreadsheet", label: "Krijo tabelë", icon: Sheet },
  { kind: "site", label: "Krijo sajt", icon: AppWindow },
];

const sectionTitle = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
const menuButton = "flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground";

/** The right-hand area of LEAH: results (create + the latest ones) and sources. */
export function LeahWorkPanel({ images, latestText, attachmentNames, onAttach, onCreate, onPickFiles }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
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

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto p-4">
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className={sectionTitle}>Rezultate</h2>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={menuButton} aria-label="Krijo një rezultat"><Plus className="h-4 w-4" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {OUTPUTS.map(({ kind, label, icon: Icon }) => (
                <DropdownMenuItem key={kind} onClick={() => onCreate(kind)}><Icon className="mr-2 h-4 w-4" />{label}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {images.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1" role="listbox" aria-label="Imazhet e gjeneruara">
            {images.map((image) => (
              <button key={image.id} type="button" role="option" aria-selected={image.id === selected?.id} onClick={() => setSelectedId(image.id)} className={`shrink-0 rounded-md border px-2 py-1 text-xs ${image.id === selected?.id ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}>
                {image.label}
              </button>
            ))}
          </div>
        )}
        {selected
          ? url ? <LeahAnnotator src={url} onAttach={onAttach} /> : <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          : <p className="text-sm text-muted-foreground">Krijo një rezultat me + ose kërkoji LEAH një imazh. Imazhet shfaqen këtu që t’i shënosh.</p>}
        {latestText && (
          <div>
            <h3 className="mb-1 mt-2 text-xs font-medium text-muted-foreground">Përgjigjja e fundit</h3>
            <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border bg-muted/20 p-3 text-sm">{latestText}</div>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className={sectionTitle}>Burime</h2>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={menuButton} aria-label="Shto një burim"><Plus className="h-4 w-4" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem asChild><Link to="/leah/plugins"><Plug className="mr-2 h-4 w-4" />Lidh shtesa</Link></DropdownMenuItem>
              <DropdownMenuItem onClick={() => fileInput.current?.click()}><FileUp className="mr-2 h-4 w-4" />Shto foto dhe skedarë</DropdownMenuItem>
              <DropdownMenuItem asChild><Link to="/knowledge-base"><LibraryBig className="mr-2 h-4 w-4" />Shto nga biblioteka</Link></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".pdf,.txt,.md,.json,image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void onPickFiles(files); }}
          />
        </div>
        <Link to="/sources?type=website" className="flex items-center gap-2 rounded-md px-1 py-1.5 text-sm hover:bg-muted"><Globe className="h-4 w-4 text-muted-foreground" />Kërkim në web</Link>
        {attachmentNames.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground" aria-label="Skedarët gati për kërkesën tjetër">
            {attachmentNames.map((name, i) => <li key={`${name}-${i}`} className="truncate rounded border px-2 py-1">{name}</li>)}
          </ul>
        )}
      </section>
    </div>
  );
}
