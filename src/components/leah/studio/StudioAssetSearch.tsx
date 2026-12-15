import { useEffect, useRef, useState, type FormEvent } from "react";
import { findStudioAssets, type AssetKind, type StudioAsset } from "./studioCommonsAssets";
export type { StudioAsset } from "./studioCommonsAssets";

export function StudioAssetSearch({ initialQuery = "", onSelect }: { initialQuery?: string; onSelect: (asset: StudioAsset) => void }) {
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
      setStatus(data.partial ? "Disa lloje materialesh nuk u ngarkuan. Provo sërish." : "");
    } catch (error) {
      if (abort.current === controller && !controller.signal.aborted) {
        setStatus(error instanceof Error ? error.message : "Kërkimi nuk u krye. Provo sërish.");
      }
    } finally {
      if (abort.current === controller && !controller.signal.aborted) setLoading(false);
    }
  }

  return <section aria-label="Kërkimi i materialeve publike" className="space-y-3 rounded-lg border p-3">
    <h3 className="font-semibold">Kërko materiale për ripërdorim</h3>
    <p className="text-xs text-muted-foreground">Wikimedia Commons. Termi i kërkimit dërgohet te Commons. Ruaj burimin dhe kreditet; CC BY-SA kërkon ndarje me të njëjtën licencë kur përshtat materialin.</p>
    <form className="flex flex-wrap gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); void search(query, kind); }}>
      <input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Termi i kërkimit" maxLength={120} placeholder="P.sh. Tirana ose green screen" className="min-w-[10rem] flex-1 rounded border bg-background p-2" />
      <select value={kind} onChange={(event) => setKind(event.target.value as AssetKind)} aria-label="Lloji i materialit" className="rounded border bg-background p-2">
        <option value="all">Foto dhe video</option><option value="image">Foto</option><option value="video">Video</option>
      </select>
      <button type="submit" disabled={query.trim().length < 2} className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">Kërko</button>
      <button type="button" onClick={() => { setKind("video"); setQuery("green screen"); void search("green screen", "video"); }} className="rounded border px-3 py-2">Green screen</button>
    </form>
    <div role="status" aria-live="polite" className="text-sm text-muted-foreground">{loading ? "Duke kërkuar…" : status || (searched && !results.length ? "Pa rezultate me licencë të verifikueshme. Provo një term tjetër ose në anglisht." : "")}</div>
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 overflow-auto max-h-80">
      {results.map((asset) => <li key={asset.id} className="space-y-1 overflow-hidden rounded border p-2">
        {asset.thumbnailUrl && <img src={asset.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="aspect-video w-full rounded bg-muted object-cover" />}
        <p className="break-words text-sm font-medium">{asset.title}</p>
        <p className="break-words text-xs text-muted-foreground">{asset.kind === "video" ? "Video" : "Foto"} · {asset.author}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <a href={asset.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">Burimi</a>
          <a href={asset.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline">{asset.license}</a>
          <button type="button" onClick={() => onSelect(asset)} className="ml-auto rounded border px-2 py-1">Përdor</button>
        </div>
      </li>)}
    </ul>
  </section>;
}
