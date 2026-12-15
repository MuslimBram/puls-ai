import { useState } from "react";
import { Clapperboard, ExternalLink, Search } from "lucide-react";
import { Link } from "react-router-dom";
import { StudioAssetSearch, type StudioAsset } from "@/components/leah/studio/StudioAssetSearch";

import { STUDIO_ASSET_SELECTION } from "@/components/leah/studio/assetSelection";
export default function LeahStudioMaterials() {
  const [asset, setAsset] = useState<StudioAsset | null>(null);
  const [storageProblem, setStorageProblem] = useState(false);
  return <main className="mx-auto max-w-4xl space-y-5 px-4 py-8">
    <Link to="/sq" className="text-sm text-primary underline">Pulse AI</Link>
    <div><h1 className="flex items-center gap-2 text-2xl font-semibold"><Search className="size-5 text-primary" /> Materiale publike për LEAH</h1>
      <p className="mt-2 text-sm text-muted-foreground">Kërko foto, video dhe Green Screen në Wikimedia Commons. Shfaqen vetëm rezultate me licencë të identifikuar për ripërdorim. Kontrollo burimin dhe ruaj emrin e autorit e licencën kur eksporton.</p></div>
    <StudioAssetSearch onSelect={setAsset} />
    {asset && <section className="space-y-2 rounded-xl border p-4" aria-label="Materiali i zgjedhur">
      <h2 className="font-semibold">{asset.title}</h2>
      <p className="text-sm">{asset.author} · <a className="underline" href={asset.licenseUrl} target="_blank" rel="noreferrer">{asset.license}</a></p>
      <div className="flex flex-wrap gap-4 text-sm">
        <a className="inline-flex items-center gap-1 text-primary underline" href={asset.sourceUrl} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> Shiko burimin</a>
        <Link className="inline-flex items-center gap-1 text-primary underline" to="/leah/studio?new=video&publicAsset=1"
          onClick={(event) => {
            try { sessionStorage.setItem(STUDIO_ASSET_SELECTION, JSON.stringify(asset)); }
            catch { event.preventDefault(); setStorageProblem(true); }
          }}><Clapperboard className="size-4" /> Hape në montazh</Link>
      </div>
      {storageProblem && <p role="alert" className="text-sm">Shfletuesi nuk e ruajti përzgjedhjen. Kërkoje materialin nga redaktuesi i videos në LEAH.</p>}
    </section>}
  </main>;
}
