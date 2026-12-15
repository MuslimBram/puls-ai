import { supabase } from "@/integrations/supabase/client";
import { useEffect, useRef, useState } from "react";
import { useTr } from "@/lib/uiSq";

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
  const tr = useTr();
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
      if (!original) throw new Error(tr("The original photo is not in this browser."));
      const bitmap = await createImageBitmap(original);
      const output = document.createElement("canvas");
      try {
        const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
        output.width = Math.max(1, Math.round(bitmap.width * scale));
        output.height = Math.max(1, Math.round(bitmap.height * scale));
        const ctx = output.getContext("2d");
        if (!ctx) throw new Error(tr("This browser cannot open the editor."));
        ctx.drawImage(bitmap, 0, 0, output.width, output.height);
        for (const edit of JSON.parse(editsKey) as Edit[]) {
          if (cancelled) return;
          if (edit.kind === "clone") clonePatch(ctx, edit.at, edit.from, edit.radius);
          else if (edit.kind === "overlay") {
            const asset = await localAsset(edit.asset);
            if (!asset) throw new Error(tr("An added element is not in this browser."));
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
      if (!cancelled) setStatus(error instanceof Error ? error.message : tr("The photo did not open."));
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
      if (!ctx) throw new Error(tr("The view could not be prepared."));
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, flat.width, flat.height);
      ctx.drawImage(input, 0, 0, flat.width, flat.height);
      const encoded = flat.toDataURL("image/jpeg", 0.82).split(",")[1];
      if (!encoded || encoded.length > 1_400_000) throw new Error(tr("The view is too large for AI editing."));
      const { data, error } = await supabase.functions.invoke("leah-chat", {
        headers: { "x-leah-session": sessionToken },
        body: { action: "media", media: { kind: "image", prompt: prompt.trim(), image_edit: encoded } },
      });
      if (error || data?.status !== "succeeded" || typeof data.image_base64 !== "string" || data.image_base64.length > 5_600_000) {
        throw new Error(tr("The AI edit did not run. Check that it is active and that you have quota; the manual tools stay open."));
      }
      const bytes = Uint8Array.from(atob(data.image_base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: "image/png" });
      const id = crypto.randomUUID();
      await localAsset(id, new File([blob], "edit.png", { type: "image/png" }));
      setAiResult({ id, url: URL.createObjectURL(blob) });
    } catch (error) { setStatus(error instanceof Error ? error.message : tr("The AI edit did not run.")); }
    finally { setAiBusy(false); }
  };
  const upload = async (file: File | undefined, kind: "source" | "overlay") => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 15 * 1024 * 1024) {
      setStatus(tr("Choose a PNG, JPEG or WebP up to 15 MB.")); return;
    }
    try {
      const image = await createImageBitmap(file);
      image.close();
      const id = crypto.randomUUID();
      await localAsset(id, file);
      setStatus("");
      if (kind === "source") { setFrom(null); persist({ source: id, edits: [] }); }
      else { setOverlay(id); setMode("overlay"); }
    } catch { setStatus(tr("The photo was not saved. Check the format and the browser's storage.")); }
  };
  return <section className="space-y-3" aria-label={tr("Photo editing")}>
    <h3 className="font-semibold">{tr("Photo editing")}</h3>
    <p className="text-sm text-muted-foreground">{tr("The original stays untouched. Files are kept only in this browser; the finished photo can be downloaded.")}</p>
    <label className="block text-sm">{tr("Original photo")}
      <input className="block w-full" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { void upload(event.target.files?.[0], "source"); event.target.value = ""; }} />
    </label>
    {sourceKey && <>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded border px-2 py-1" aria-pressed={mode === "clone"} onClick={() => { setFrom(null); setMode("clone"); }}>{tr("Hide with a source area")}</button>
        <label className="text-sm">{tr("Add an element")}
          <input className="block w-full" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { void upload(event.target.files?.[0], "overlay"); event.target.value = ""; }} />
        </label>
      </div>
      <p className="text-sm">{mode === "overlay" ? tr("Click where the element should go.") : from ? tr("Now click the object you want to hide.") : tr("Click a similar area to use as the fill.")}</p>
      <label className="block text-sm">{tr("Size")} ({size}%)
        <input type="range" min={2} max={40} value={size} onChange={(event) => setSize(Number(event.target.value))} />
      </label>
      <canvas ref={canvas} className="block max-h-[45vh] max-w-full rounded border" style={{ cursor: ready ? "crosshair" : "default" }} aria-label={tr("Photo view")} onClick={(event) => {
        if (!ready || photo.edits.length >= 100) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const at = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
        if (mode === "clone" && !from) { setFrom(at); return; }
        const edit: Edit | undefined = mode === "clone" && from ? { kind: "clone", at, from, radius: size / 200 }
          : overlay ? { kind: "overlay", at, asset: overlay, width: size / 100 } : undefined;
        if (edit) { persist({ ...photo, edits: [...photo.edits, edit] }); setFrom(null); }
      }} />
      {photo.edits.length >= 100 && <p className="text-sm">{tr("You reached the limit of 100 steps. Download the result before starting a new edit.")}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded border px-2 py-1" disabled={!photo.edits.length} onClick={() => persist({ ...photo, edits: photo.edits.slice(0, -1) })}>{tr("Undo the step")}</button>
        <button type="button" className="rounded border px-2 py-1" disabled={!ready} onClick={() => canvas.current?.toBlob((blob) => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = "leah-foto.png";
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }, "image/png")}>{tr("Download PNG")}</button>
      </div>
    </>}
    {ready && sessionToken && <div className="space-y-2 rounded border p-2">
      <label className="block text-sm">{tr("Instruction for AI")}
        <textarea maxLength={2000} className="block w-full rounded border bg-background p-1" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={tr("E.g. remove the sign on the right…")} />
      </label>
      <p className="text-xs text-muted-foreground">{tr("This sends the view to OpenAI and uses the image quota when the service is active. The original does not change.")}</p>
      <button type="button" className="rounded border px-2 py-1" disabled={aiBusy || prompt.trim().length < 2} onClick={() => { void editWithAi(); }}>{aiBusy ? tr("Editing…") : tr("Try the AI edit")}</button>
      {aiResult && <div className="space-y-2">
        <img className="max-h-60 rounded" src={aiResult.url} alt={tr("AI edit preview")} />
        <button type="button" className="rounded border px-2 py-1" onClick={() => { setFrom(null); persist({ source: aiResult.id, edits: [] }); setAiResult(undefined); }}>{tr("Use the result")}</button>
      </div>}
    </div>}
    {status && <p role="status" className="text-sm text-destructive">{status}</p>}
  </section>;
}
