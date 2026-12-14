import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Loader2, MousePointer2, Pencil, Redo2, Square, Trash2, Type, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  canRedo, canUndo, commit, emptyHistory, hitTest, moveShape, redo, shapeBounds, undo,
  type History, type Point, type Shape,
} from "@/lib/annotationHistory";

type Tool = "select" | "pen" | "rect" | "text";
const COLORS = ["#fca5a5", "#ef4444", "#facc15", "#22c55e", "#38bdf8", "#ffffff"];
const WIDTHS = [2, 4, 8, 14];
const MAX_SIDE = 2000;

type Props = {
  /** Signed or public URL of the image to mark up. */
  src: string;
  /** Called with the marked-up image as a PNG file. */
  onAttach: (file: File) => Promise<void> | void;
};

export function LeahAnnotator({ src, onAttach }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [history, setHistory] = useState<History>(emptyHistory);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [widthIndex, setWidthIndex] = useState(1);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [textBox, setTextBox] = useState<{ at: Point; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const dragRef = useRef<{ start: Point; origin?: Shape[]; id?: string } | null>(null);

  // Load through a blob so the canvas is never "tainted" and can be exported.
  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    setReady(false);
    setLoadError(false);
    setHistory(emptyHistory());
    setSelectedId(null);
    (async () => {
      try {
        const blob = await (await fetch(src)).blob();
        objectUrl = URL.createObjectURL(blob);
        const image = new Image();
        image.onload = () => {
          if (!alive) return;
          imageRef.current = image;
          setReady(true);
        };
        image.onerror = () => alive && setLoadError(true);
        image.src = objectUrl;
      } catch {
        if (alive) setLoadError(true);
      }
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  const render = useCallback((withSelection: boolean) => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image) return;
    const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.round(image.naturalWidth * scale);
    const height = Math.round(image.naturalHeight * scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    const shapes = draft ? [...history.present, draft] : history.present;
    for (const shape of shapes) {
      ctx.strokeStyle = shape.color;
      ctx.fillStyle = shape.color;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (shape.kind === "pen") {
        ctx.lineWidth = shape.width;
        ctx.beginPath();
        shape.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        if (shape.points.length === 1) ctx.lineTo(shape.points[0].x + 0.01, shape.points[0].y);
        ctx.stroke();
      } else if (shape.kind === "rect") {
        ctx.lineWidth = shape.width;
        ctx.strokeRect(shape.x, shape.y, shape.w, shape.h);
      } else {
        ctx.font = `600 ${shape.size}px sans-serif`;
        ctx.fillText(shape.text, shape.x, shape.y);
      }
    }
    if (withSelection && selectedId) {
      const selected = shapes.find((s) => s.id === selectedId);
      if (selected) {
        const b = shapeBounds(selected);
        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#60a5fa";
        ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
        ctx.restore();
      }
    }
  }, [draft, history.present, selectedId]);

  useEffect(() => { if (ready) render(true); }, [ready, render]);

  const pointFrom = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };
  // Line thickness is chosen on screen, so scale it to the image's own pixels.
  const lineWidth = () => {
    const canvas = canvasRef.current;
    if (!canvas) return WIDTHS[widthIndex];
    const rect = canvas.getBoundingClientRect();
    return WIDTHS[widthIndex] * (canvas.width / Math.max(rect.width, 1));
  };
  const newId = () => crypto.randomUUID();

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!ready) return;
    const at = pointFrom(event);
    setPaletteOpen(false);
    if (tool === "text") {
      // Keep focus for the text field that is about to open (a click on the canvas would blur it).
      event.preventDefault();
      setTextBox({ at, value: "" });
      return;
    }
    canvasRef.current?.setPointerCapture(event.pointerId);
    if (tool === "select") {
      const hit = hitTest(history.present, at);
      setSelectedId(hit?.id ?? null);
      if (hit) dragRef.current = { start: at, origin: history.present, id: hit.id };
      return;
    }
    dragRef.current = { start: at };
    setDraft(tool === "pen"
      ? { id: newId(), kind: "pen", color, width: lineWidth(), points: [at] }
      : { id: newId(), kind: "rect", color, width: lineWidth(), x: at.x, y: at.y, w: 0, h: 0 });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const at = pointFrom(event);
    if (tool === "select" && drag.origin && drag.id) {
      const dx = at.x - drag.start.x;
      const dy = at.y - drag.start.y;
      // Preview the move without recording a history step yet.
      setHistory((h) => ({ ...h, present: drag.origin!.map((s) => (s.id === drag.id ? moveShape(s, dx, dy) : s)) }));
      return;
    }
    setDraft((current) => {
      if (!current) return current;
      if (current.kind === "pen") return { ...current, points: [...current.points, at] };
      if (current.kind === "rect") return { ...current, w: at.x - drag.start.x, h: at.y - drag.start.y };
      return current;
    });
  };

  const onPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (tool === "select" && drag.origin) {
      // Record the finished move as one undo step.
      setHistory((h) => (h.present === drag.origin ? h : commit({ ...h, present: drag.origin! }, h.present)));
      return;
    }
    if (draft) {
      const tooSmall = draft.kind === "rect" && Math.abs(draft.w) < 3 && Math.abs(draft.h) < 3;
      if (!tooSmall) setHistory((h) => commit(h, [...h.present, draft]));
      setDraft(null);
    }
  };

  const commitText = () => {
    if (!textBox) return;
    const value = textBox.value.trim();
    if (value) {
      const size = Math.max(16, lineWidth() * 5);
      setHistory((h) => commit(h, [...h.present, { id: newId(), kind: "text", color, size, x: textBox.at.x, y: textBox.at.y, text: value }]));
    }
    setTextBox(null);
  };

  const remove = () => {
    if (selectedId) {
      setHistory((h) => commit(h, h.present.filter((s) => s.id !== selectedId)));
      setSelectedId(null);
    } else if (history.present.length > 0) {
      setHistory((h) => commit(h, []));
    }
  };

  const attach = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setBusy(true);
    try {
      setSelectedId(null);
      render(false);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("export");
      await onAttach(new File([blob], `leah-shenim-${Date.now()}.png`, { type: "image/png" }));
    } finally {
      setBusy(false);
      render(true);
    }
  };

  const toolButton = (id: Tool, label: string, Icon: typeof Pencil) => (
    <button
      type="button"
      onClick={() => { setTool(id); setTextBox(null); if (id !== "select") setSelectedId(null); }}
      className={`flex h-8 w-8 items-center justify-center rounded-full ${tool === id ? "bg-primary/20 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
      aria-label={label}
      aria-pressed={tool === id}
      title={label}
    >
      <Icon className="h-4 w-4" />
    </button>
  );

  if (loadError) return <p className="text-sm text-destructive">Imazhi nuk u hap. Provo sërish.</p>;
  if (!ready) return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-lg border bg-black/20">
        <canvas
          ref={canvasRef}
          className="block h-auto w-full touch-none select-none"
          style={{ cursor: tool === "select" ? "default" : tool === "text" ? "text" : "crosshair" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        />
        {textBox && canvasRef.current && (
          <input
            autoFocus
            value={textBox.value}
            onChange={(e) => setTextBox({ ...textBox, value: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") commitText(); if (e.key === "Escape") setTextBox(null); }}
            onBlur={commitText}
            placeholder="Shkruaj dhe shtyp Enter"
            className="absolute rounded border bg-background/90 px-2 py-1 text-sm shadow"
            style={{
              left: `${(textBox.at.x / canvasRef.current.width) * 100}%`,
              top: `${(textBox.at.y / canvasRef.current.height) * 100}%`,
              transform: "translateY(-100%)",
              color: color === "#ffffff" ? undefined : color,
            }}
          />
        )}
      </div>

      <div className="relative flex flex-wrap items-center gap-1 rounded-full border bg-card px-2 py-1 shadow-sm" role="toolbar" aria-label="Veglat e shënimit">
        {toolButton("select", "Zgjidh dhe lëviz", MousePointer2)}
        {toolButton("pen", "Laps", Pencil)}
        {toolButton("rect", "Katror", Square)}
        {toolButton("text", "Tekst", Type)}
        <button type="button" onClick={() => setPaletteOpen((o) => !o)} className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-muted" aria-label="Ngjyra" aria-expanded={paletteOpen} title="Ngjyra">
          <span className="h-5 w-5 rounded-full border" style={{ background: color }} />
        </button>
        {paletteOpen && (
          <div className="absolute bottom-full left-0 z-10 mb-2 flex gap-1 rounded-full border bg-card p-1.5 shadow-lg">
            {COLORS.map((c) => (
              <button key={c} type="button" onClick={() => { setColor(c); setPaletteOpen(false); }} className={`h-6 w-6 rounded-full border ${c === color ? "ring-2 ring-primary" : ""}`} style={{ background: c }} aria-label={`Ngjyra ${c}`} />
            ))}
          </div>
        )}
        <button type="button" onClick={() => setWidthIndex((i) => (i + 1) % WIDTHS.length)} className="flex h-8 w-10 items-center justify-center rounded-full hover:bg-muted" aria-label={`Trashësia ${WIDTHS[widthIndex]}`} title="Trashësia e vijës">
          <span className="w-6 rounded-full bg-foreground" style={{ height: WIDTHS[widthIndex] }} />
        </button>
        <button type="button" onClick={() => setHistory(undo)} disabled={!canUndo(history)} className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-40" aria-label="Zhbëj" title="Zhbëj"><Undo2 className="h-4 w-4" /></button>
        <button type="button" onClick={() => setHistory(redo)} disabled={!canRedo(history)} className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-40" aria-label="Ribëj" title="Ribëj"><Redo2 className="h-4 w-4" /></button>
        <button type="button" onClick={remove} disabled={history.present.length === 0} className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-40" aria-label={selectedId ? "Fshi shenjën e zgjedhur" : "Pastro të gjitha"} title={selectedId ? "Fshi shenjën e zgjedhur" : "Pastro të gjitha"}><Trash2 className="h-4 w-4" /></button>
        <Button type="button" size="sm" className="ml-auto h-8 rounded-full" onClick={() => void attach()} disabled={busy || history.present.length === 0}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Shto në bisedë"}
        </Button>
      </div>
      {history.present.length === 0 && <p className="text-[11px] text-muted-foreground">Vizato ose shkruaj mbi imazh, pastaj shtoje në bisedë që LEAH ta shohë.</p>}
    </div>
  );
}
