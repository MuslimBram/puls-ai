import { useEffect, useRef, useState, type FormEvent } from "react";
import { findStudioAssets, type AssetKind, type StudioAsset } from "./studioCommonsAssets";
import { useTr } from "@/lib/uiSq";
export type { StudioAsset } from "./studioCommonsAssets";

export function StudioAssetSearch({ initialQuery = "", onSelect }: { initialQuery?: string; onSelect: (asset: StudioAsset) => void }) {
  const tr = useTr();
  const [query, setQuery] = useState(initialQuery);
  const [kind, setKind] = useState<AssetKind>("all");
  const [results, setResults] = useState<StudioAsset[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [status, setStatus] = useState("");
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { setQuery(initialQuery); }, [initialQuery]);

  async function search(value: string, assetKind: AssetKind) {
    if (value.trim().length < 2) return;
    // Do not send prompts or project data to a public source until the user submits the term.
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setSearched(true);
    setStatus("");
    setLoading(true);
    setResults([]);
    try {
      const data = await findStudioAssets(value, assetKind, controller.signal);
      if (abort.current !== controller) return;
      setResults(data.assets);
      setStatus(data.partial ? tr("Some kinds of media did not load. Try again.") : "");
    } catch (error) {
      if (abort.current === controller && !controller.signal.aborted) {
        setStatus(error instanceof Error ? error.message : tr("The search did not run. Try again."));
      }
    } finally {
      if (abort.current === controller && !controller.signal.aborted) setLoading(false);
    }
  }

  return <section aria-label={tr("Public media search")} className="space-y-3 rounded-lg border p-3">
    <h3 className="font-semibold">{tr("Search for reusable media")}</h3>
    <p className="text-xs text-muted-foreground">{tr("Wikimedia Commons. The search term is sent to Commons. Keep the source and credits; CC BY-SA requires sharing under the same licence when you adapt the material.")}</p>
    <form className="flex flex-wrap gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); void search(query, kind); }}>
      <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label={tr("Search term")} maxLength={120} placeholder={tr("E.g. Tirana or green screen")} className="min-w-[10rem] flex-1 rounded border bg-background p-2" />
      <select value={kind} onChange={(event) => setKind(event.target.value as AssetKind)} aria-label={tr("Kind of media")} className="rounded border bg-background p-2">
        <option value="all">{tr("Photos and videos")}</option><option value="image">{tr("Photos")}</option><option value="video">{tr("Video")}</option>
      </select>
      <button type="submit" disabled={query.trim().length < 2} className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">{tr("Search")}</button>
      <button type="button" onClick={() => { setKind("video"); setQuery("green screen"); void search("green screen", "video"); }} className="rounded border px-3 py-2">{tr("Green screen")}</button>
    </form>
    <div role="status" aria-live="polite" className="text-sm text-muted-foreground">{loading ? tr("Searching…") : status || (searched && !results.length ? tr("No results with a verifiable licence. Try another term, or one in English.") : "")}</div>
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 overflow-auto max-h-80">
      {results.map((asset) => <li key={asset.id} className="space-y-1 overflow-hidden rounded border p-2">
        {asset.thumbnailUrl && <img src={asset.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="aspect-video w-full rounded bg-muted object-cover" />}
        <p className="break-words text-sm font-medium">{asset.title}</p>
        <p className="break-words text-xs text-muted-foreground">{asset.kind === "video" ? tr("Video") : tr("Photos")} · {asset.author}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <a href={asset.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">{tr("Source")}</a>
          <a href={asset.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline">{asset.license}</a>
          <button type="button" onClick={() => onSelect(asset)} className="ml-auto rounded border px-2 py-1">{tr("Use")}</button>
        </div>
      </li>)}
    </ul>
  </section>;
}
