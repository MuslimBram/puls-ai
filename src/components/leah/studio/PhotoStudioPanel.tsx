import { supabase } from "@/integrations/supabase/client";
import { useEffect, useRef, useState } from "react";

type Point = { x: number; y: number };
type Edit =
  | { kind: "clone"; at: Point; from: Point; radius: number }
  | { kind: "overlay"; at: Point; asset: string; width: number };
type Photo = { source?: string; edits: Edit[] };
type Props = { value: Record<string, unknown>; onChange: (value: Record<string, unknown>) => void; brief?: string; workspaceId?: string; sessionToken?: string };

function decode(value: Record<string, unknown>): Photo {
  const data = value.photo as Partial<Photo> | undefined;
  return { source: data?.source, edits: Array.isArray(data?.edits) ? data.edits : [] };
}

async function localAsset(id: string, file?: File): Promise<Blob | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("pulse-leah-photo", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("images");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("images", file ? "readwrite" : "readonly");
      const store = tx.objectStore("images");
      const req = file ? store.put(file, id) : store.get(id);
      tx.oncomplete = () => resolve(file ? undefined : req.result);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}
function coverImage(context: CanvasRenderingContext2D, image: ImageBitmap, at: Point, widthFraction: number) {
  const width = context.canvas.width * widthFraction;
  const height = width * image.height / image.width;
  context.drawImage(image, context.canvas.width * at.x - width / 2, context.canvas.height * at.y - height / 2, width, height);
}
function clonePatch(context: CanvasRenderingContext2D, at: Point, from: Point, radiusFraction: number) {
  const { width, height } = context.canvas;
  const r = Math.max(1, Math.round(Math.min(width, height) * radiusFraction));
  const sx = from.x * width, sy = from.y * height;
  const tx = at.x * width, ty = at.y * height;
  // Snapshot before drawing so overlapping source and destination do not feed back.
  const snapshot = document.createElement("canvas");
  snapshot.width = snapshot.height = r * 2;
  const patch = snapshot.getContext("2d");
  if (!patch) return;
  patch.drawImage(context.canvas, r - sx, r - sy);
  patch.globalCompositeOperation = "destination-in";
  const feather = patch.createRadialGradient(r, r, r * 0.75, r, r, r);
  feather.addColorStop(0, "#fff");
  feather.addColorStop(1, "transparent");
  patch.fillStyle = feather;
  patch.fillRect(0, 0, r * 2, r * 2);
  context.drawImage(snapshot, tx - r, ty - r);
}

export function PhotoStudioPanel({ value, onChange, sessionToken }: Props) {
  const photo = decode(value);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<"clone" | "overlay">("clone");
  const [from, setFrom] = useState<Point | null>(null);
  const [overlay, setOverlay] = useState<string>();
  const [size, setSize] = useState(12);
  const [status, setStatus] = useState("");
  const [ready, setReady] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<{ id: string; url: string }>();
  const aiResultUrl = aiResult?.url;
  useEffect(() => () => { if (aiResultUrl) URL.revokeObjectURL(aiResultUrl); }, [aiResultUrl]);
  const sourceKey = photo.source;
  const editsKey = JSON.stringify(photo.edits);
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    if (!sourceKey) return;
    (async () => {
      setStatus("");
      const original = await localAsset(sourceKey);
      if (!original) throw new Error("Fotografia origjinale nuk ndodhet në këtë shfletues.");
      const bitmap = await createImageBitmap(original);
      const output = document.createElement("canvas");
      try {
        const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
        output.width = Math.max(1, Math.round(bitmap.width * scale));
        output.height = Math.max(1, Math.round(bitmap.height * scale));
        const ctx = output.getContext("2d");
        if (!ctx) throw new Error("Ky shfletues nuk mund ta hapë editorin.");
        ctx.drawImage(bitmap, 0, 0, output.width, output.height);
        for (const edit of JSON.parse(editsKey) as Edit[]) {
          if (cancelled) return;
          if (edit.kind === "clone") clonePatch(ctx, edit.at, edit.from, edit.radius);
          else if (edit.kind === "overlay") {
            const asset = await localAsset(edit.asset);
            if (!asset) throw new Error("Një element i shtuar nuk ndodhet në këtë shfletues.");
            const layer = await createImageBitmap(asset);
            try { coverImage(ctx, layer, edit.at, edit.width); } finally { layer.close(); }
          }
        }
        if (cancelled || !canvas.current) return;
        canvas.current.width = output.width;
        canvas.current.height = output.height;
        canvas.current.getContext("2d")?.drawImage(output, 0, 0);
        setReady(true);
      } finally { bitmap.close(); }
    })().catch((error: unknown) => {
      if (!cancelled) setStatus(error instanceof Error ? error.message : "Fotografia nuk u hap.");
    });
    return () => { cancelled = true; };
  }, [sourceKey, editsKey]);

  const persist = (next: Photo) => onChange({ ...value, photo: next });
  const editWithAi = async () => {
    const input = canvas.current;
    if (!input || !ready || !sessionToken || aiBusy || prompt.trim().length < 2) return;
    setAiBusy(true);
    setAiResult(undefined);
    setStatus("");
    try {
      const flat = document.createElement("canvas");
      const scale = Math.min(1, 960 / Math.max(input.width, input.height));
      flat.width = Math.max(1, Math.round(input.width * scale));
      flat.height = Math.max(1, Math.round(input.height * scale));
      const ctx = flat.getContext("2d");
      if (!ctx) throw new Error("Pamja nuk mund të përgatitet.");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, flat.width, flat.height);
      ctx.drawImage(input, 0, 0, flat.width, flat.height);
      const encoded = flat.toDataURL("image/jpeg", 0.82).split(",")[1];
      if (!encoded || encoded.length > 1_400_000) throw new Error("Pamja është tepër e madhe për modifikimin me AI.");
      const { data, error } = await supabase.functions.invoke("leah-chat", {
        headers: { "x-leah-session": sessionToken },
        body: { action: "media", media: { kind: "image", prompt: prompt.trim(), image_edit: encoded } },
      });
      if (error || data?.status !== "succeeded" || typeof data.output_path !== "string") {
        throw new Error("Redaktimi me AI nuk u krye. Kontrollo nëse është aktiv dhe nëse ke kuotë; mjetet manuale mbeten të hapura.");
      }
      const { data: blob, error: downloadError } = await supabase.storage.from("leah-attachments").download(data.output_path);
      if (downloadError || !blob) throw new Error("Rezultati i AI-së nuk u shkarkua.");
      const id = crypto.randomUUID();
      await localAsset(id, new File([blob], "edit.png", { type: "image/png" }));
      setAiResult({ id, url: URL.createObjectURL(blob) });
    } catch (error) { setStatus(error instanceof Error ? error.message : "Redaktimi me AI nuk u krye."); }
    finally { setAiBusy(false); }
  };
  const upload = async (file: File | undefined, kind: "source" | "overlay") => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 15 * 1024 * 1024) {
      setStatus("Zgjidh PNG, JPEG ose WebP deri në 15 MB."); return;
    }
    try {
      const image = await createImageBitmap(file);
      image.close();
      const id = crypto.randomUUID();
      await localAsset(id, file);
      setStatus("");
      if (kind === "source") { setFrom(null); persist({ source: id, edits: [] }); }
      else { setOverlay(id); setMode("overlay"); }
    } catch { setStatus("Fotografia nuk u ruajt. Kontrollo formatin dhe hapësirën e shfletuesit."); }
  };
  return <section className="space-y-3" aria-label="Redaktim fotografie">
    <h3 className="font-semibold">Redaktim fotografie</h3>
    <p className="text-sm text-muted-foreground">Origjinali mbetet i paprekur. Skedarët ruhen vetëm në këtë shfletues; fotografia e përfunduar mund të shkarkohet.</p>
    <label className="block text-sm">Fotografia origjinale
      <input className="block w-full" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { void upload(event.target.files?.[0], "source"); event.target.value = ""; }} />
    </label>
    {sourceKey && <>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded border px-2 py-1" aria-pressed={mode === "clone"} onClick={() => { setFrom(null); setMode("clone"); }}>Fshih me zonë burimore</button>
        <label className="text-sm">Shto një element
          <input className="block w-full" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { void upload(event.target.files?.[0], "overlay"); event.target.value = ""; }} />
        </label>
      </div>
      <p className="text-sm">{mode === "overlay" ? "Kliko ku do të vendoset elementi." : from ? "Tani kliko mbi objektin që do të fshehësh." : "Kliko në një zonë të ngjashme që do të përdoret si mbushje."}</p>
      <label className="block text-sm">Madhësia ({size}%)
        <input type="range" min={2} max={40} value={size} onChange={(event) => setSize(Number(event.target.value))} />
      </label>
      <canvas ref={canvas} className="block max-h-[45vh] max-w-full rounded border" style={{ cursor: ready ? "crosshair" : "default" }} aria-label="Pamja e fotografisë" onClick={(event) => {
        if (!ready || photo.edits.length >= 100) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const at = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
        if (mode === "clone" && !from) { setFrom(at); return; }
        const edit: Edit | undefined = mode === "clone" && from ? { kind: "clone", at, from, radius: size / 200 }
          : overlay ? { kind: "overlay", at, asset: overlay, width: size / 100 } : undefined;
        if (edit) { persist({ ...photo, edits: [...photo.edits, edit] }); setFrom(null); }
      }} />
      {photo.edits.length >= 100 && <p className="text-sm">Arrite kufirin prej 100 hapash. Shkarko rezultatin para se të nisësh një redaktim të ri.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded border px-2 py-1" disabled={!photo.edits.length} onClick={() => persist({ ...photo, edits: photo.edits.slice(0, -1) })}>Zhbëj hapin</button>
        <button type="button" className="rounded border px-2 py-1" disabled={!ready} onClick={() => canvas.current?.toBlob((blob) => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = "leah-foto.png";
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }, "image/png")}>Shkarko PNG</button>
      </div>
    </>}
    {ready && sessionToken && <div className="space-y-2 rounded border p-2">
      <label className="block text-sm">Udhëzim për AI
        <textarea maxLength={2000} className="block w-full rounded border bg-background p-1" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="P.sh. hiqe tabelën djathtas…" />
      </label>
      <p className="text-xs text-muted-foreground">Me këtë veprim pamja dërgohet te OpenAI dhe përdoret kuota e imazheve kur shërbimi është aktiv. Origjinali nuk ndryshon.</p>
      <button type="button" className="rounded border px-2 py-1" disabled={aiBusy || prompt.trim().length < 2} onClick={() => { void editWithAi(); }}>{aiBusy ? "Duke redaktuar…" : "Provo redaktimin me AI"}</button>
      {aiResult && <div className="space-y-2">
        <img className="max-h-60 rounded" src={aiResult.url} alt="Parapamja e redaktimit me AI" />
        <button type="button" className="rounded border px-2 py-1" onClick={() => { setFrom(null); persist({ source: aiResult.id, edits: [] }); setAiResult(undefined); }}>Përdore rezultatin</button>
      </div>}
    </div>}
    {status && <p role="status" className="text-sm text-destructive">{status}</p>}
  </section>;
}
