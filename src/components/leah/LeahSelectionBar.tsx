import { useEffect, useRef, useState, type RefObject } from "react";
import { Copy, CornerUpLeft, MessageSquarePlus, Sparkles } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { useTr } from "@/lib/uiSq";

export type SelectionAction = "reply" | "comment" | "ask";

/** A small bar over text selected in the chat: Copy, Reply, Comment, Ask. */
export function LeahSelectionBar({ containerRef, onAction }: { containerRef: RefObject<HTMLElement>; onAction: (action: SelectionAction, text: string) => void }) {
  const tr = useTr();
  const barRef = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<{ text: string; x: number; top: number; bottom: number } | null>(null);

  useEffect(() => {
    const read = () => {
      const selection = window.getSelection();
      const box = containerRef.current;
      if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !box) { setSel(null); return; }
      const range = selection.getRangeAt(0);
      const text = selection.toString().trim();
      if (!text || !box.contains(range.commonAncestorContainer)) { setSel(null); return; }
      const rect = range.getBoundingClientRect();
      setSel({ text, x: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom });
    };
    const afterSelect = () => window.setTimeout(read, 0);
    const onDown = (event: Event) => { if (!barRef.current?.contains(event.target as Node)) setSel(null); };
    const hide = () => setSel(null);
    const box = containerRef.current;
    document.addEventListener("mouseup", afterSelect);
    document.addEventListener("touchend", afterSelect);
    document.addEventListener("keyup", afterSelect);
    document.addEventListener("mousedown", onDown);
    box?.addEventListener("scroll", hide, { passive: true });
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("mouseup", afterSelect);
      document.removeEventListener("touchend", afterSelect);
      document.removeEventListener("keyup", afterSelect);
      document.removeEventListener("mousedown", onDown);
      box?.removeEventListener("scroll", hide);
      window.removeEventListener("resize", hide);
    };
  }, [containerRef]);

  if (!sel) return null;
  const done = () => { window.getSelection()?.removeAllRanges(); setSel(null); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(sel.text); toast.success(tr("Copied")); } catch { document.execCommand?.("copy"); toast.success(tr("Copied")); }
    done();
  };
  const run = (action: SelectionAction) => { onAction(action, sel.text); done(); };
  const left = Math.min(Math.max(sel.x, 150), window.innerWidth - 150);
  const top = sel.top < 56 ? sel.bottom + 8 : sel.top - 44;
  const button = "flex items-center gap-1.5 px-2.5 py-1.5 text-xs hover:bg-muted";

  return <div ref={barRef} role="toolbar" aria-label={tr("Selected text")} style={{ position: "fixed", left, top, transform: "translateX(-50%)" }} className="z-50 flex overflow-hidden rounded-lg border bg-card shadow-lg">
    <button type="button" className={button} onMouseDown={(e) => e.preventDefault()} onClick={() => void copy()}><Copy className="h-3.5 w-3.5" />{tr("Copy")}</button>
    <button type="button" className={`${button} border-l`} onMouseDown={(e) => e.preventDefault()} onClick={() => run("reply")}><CornerUpLeft className="h-3.5 w-3.5" />{tr("Reply")}</button>
    <button type="button" className={`${button} border-l`} onMouseDown={(e) => e.preventDefault()} onClick={() => run("comment")}><MessageSquarePlus className="h-3.5 w-3.5" />{tr("Comment")}</button>
    <button type="button" className={`${button} border-l`} onMouseDown={(e) => e.preventDefault()} onClick={() => run("ask")}><Sparkles className="h-3.5 w-3.5" />{tr("Ask")}</button>
  </div>;
}
