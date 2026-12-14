import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { LeahAnnotator } from "@/components/leah/LeahAnnotator";

export type LeahPanelImage = { id: string; path: string; label: string };

type Props = {
  images: LeahPanelImage[];
  latestText: string | null;
  onAttach: (file: File) => Promise<void> | void;
};

/** The right-hand area of LEAH: shows the latest result and lets the owner mark up an image. */
export function LeahWorkPanel({ images, latestText, onAttach }: Props) {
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

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <div>
        <h2 className="text-sm font-semibold">Puna e LEAH</h2>
        <p className="text-xs text-muted-foreground">Këtu shfaqet rezultati i fundit. Mbi imazhe mund të vizatosh ose shkruash për të treguar çfarë të ndryshojë.</p>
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
        : <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Ende nuk ka imazh për të shënuar. Kërkoji LEAH të krijojë një imazh dhe shfaqet këtu.</p>}
      {latestText && (
        <div>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Përgjigjja e fundit</h3>
          <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border bg-muted/20 p-3 text-sm">{latestText}</div>
        </div>
      )}
    </div>
  );
}
