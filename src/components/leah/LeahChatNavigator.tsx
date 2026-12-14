import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Timer } from "lucide-react";
import { useTr } from "@/lib/uiSq";

// LEAH's own look: the Pulse AI green running into red, with a gold edge.
const LEAH_GRADIENT = "linear-gradient(135deg, #16a34a 0%, #65a30d 35%, #dc2626 100%)";

export const leahMessageId = (index: number) => `leah-msg-${index}`;

/** The nearest scrolling ancestor (the dashboard's <main>), or the page itself. */
function scrollParent(el: HTMLElement | null): HTMLElement | Window {
  let node: HTMLElement | null = el;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return window;
}

/** Calls `onScroll` with the scroller whenever the conversation's page scrolls or resizes. */
function useScrollOf(anchorRef: React.RefObject<HTMLElement>, onScroll: (s: HTMLElement | Window) => void, deps: unknown[]) {
  const scroller = useRef<HTMLElement | Window | null>(null);
  useEffect(() => {
    const s = scrollParent(anchorRef.current);
    scroller.current = s;
    const run = () => onScroll(s);
    run();
    s.addEventListener("scroll", run, { passive: true });
    window.addEventListener("resize", run);
    return () => { s.removeEventListener("scroll", run); window.removeEventListener("resize", run); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorRef, ...deps]);
  return scroller;
}

type Item = { index: number; text: string };

/**
 * Inside the LEAH conversation, on its right edge: a small dash for each of
 * your requests (the current one lit up). Hover to read them and jump to one.
 * Place it as the first child of the messages box, which must be `relative`.
 */
export function LeahChatNavigator({ items, anchorRef }: { items: Item[]; anchorRef: React.RefObject<HTMLElement> }) {
  const tr = useTr();
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);

  const update = useCallback(() => {
    // The current request: the last one whose top has passed a third of the view.
    const box = anchorRef.current?.getBoundingClientRect();
    const limit = box ? box.top + box.height / 3 : window.innerHeight / 3;
    let current = 0;
    items.forEach((item, i) => {
      const el = document.getElementById(leahMessageId(item.index));
      if (el && el.getBoundingClientRect().top <= limit) current = i;
    });
    setActive(current);
  }, [items]);
  useScrollOf(anchorRef, update, [update]);

  if (items.length < 2) return null;
  const goTo = (index: number) => document.getElementById(leahMessageId(index))?.scrollIntoView({ behavior: "smooth", block: "start" });

  return <div className="pointer-events-none absolute inset-y-0 right-1.5 z-10 hidden w-6 md:block">
    <nav
      aria-label={tr("Requests in this chat")}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      className="pointer-events-auto flex justify-end pt-3"
    >
      {/* The dashes: one per request */}
      <ol className="flex max-h-[50vh] flex-col items-end gap-2 overflow-hidden py-2">
        {items.map((item, i) => <li key={item.index}>
          <button type="button" onClick={() => goTo(item.index)} aria-label={`${tr("Request")} ${i + 1}: ${item.text}`} className="flex h-2 items-center">
            <span className={`block h-[3px] rounded-full transition-all ${i === active ? "w-5" : "w-3 bg-muted-foreground/40 hover:bg-muted-foreground"}`} style={i === active ? { background: LEAH_GRADIENT } : undefined} />
          </button>
        </li>)}
      </ol>
      {/* On hover: the requests themselves */}
      {open && <ol className="absolute right-full top-0 mr-1 max-h-[50vh] w-64 space-y-0.5 overflow-y-auto rounded-xl border border-border/60 bg-popover/95 p-1.5 shadow-xl backdrop-blur">
        {items.map((item, i) => <li key={item.index}>
          <button
            type="button"
            onClick={() => goTo(item.index)}
            title={item.text}
            className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-muted ${i === active ? "font-medium text-primary" : "text-muted-foreground"}`}
          >
            {i === active && <span className="shrink-0 rounded px-1 text-[10px] font-semibold text-white" style={{ background: LEAH_GRADIENT }}>{i + 1}/{items.length}</span>}
            <span className="min-w-0 flex-1 truncate">{item.text}</span>
          </button>
        </li>)}
      </ol>}
    </nav>
  </div>;
}

/** On the page: back to the top. It fills up with LEAH's colours as you scroll down. */
export function LeahScrollUpButton({ anchorRef }: { anchorRef: React.RefObject<HTMLElement> }) {
  const tr = useTr();
  const [progress, setProgress] = useState(0);
  const [show, setShow] = useState(false);
  const scroller = useScrollOf(anchorRef, (s) => {
    const top = s instanceof Window ? window.scrollY : s.scrollTop;
    const max = s instanceof Window ? document.documentElement.scrollHeight - window.innerHeight : s.scrollHeight - s.clientHeight;
    setProgress(max > 0 ? Math.min(1, Math.max(0, top / max)) : 0);
    setShow(top > 200);
  }, []);
  if (!show) return null;
  const goUp = () => {
    const s = scroller.current;
    if (s instanceof Window || !s) window.scrollTo({ top: 0, behavior: "smooth" });
    else s.scrollTo({ top: 0, behavior: "smooth" });
  };
  const pct = Math.round(progress * 100);
  return <button
    type="button"
    onClick={goUp}
    aria-label={`${tr("Back to the start of the chat")} (${pct}%)`}
    title={`${pct}%`}
    className="fixed bottom-24 right-4 z-40 overflow-hidden rounded-xl border border-border/60 border-b-4 border-b-yellow-400 bg-background/90 shadow-lg backdrop-blur transition-transform hover:-translate-y-0.5"
  >
    {/* The fill: rises from the bottom as you go down the page */}
    <span aria-hidden className="absolute inset-x-0 bottom-0 transition-[height] duration-150" style={{ height: `${pct}%`, background: LEAH_GRADIENT }} />
    <span className="relative flex items-center gap-1 px-3 py-2 text-sm font-bold text-foreground" style={{ textShadow: pct > 40 ? "0 1px 2px rgb(0 0 0 / .6)" : undefined, color: pct > 40 ? "#fff" : undefined }}>
      <ArrowUp className="h-4 w-4" />UP
    </span>
  </button>;
}

/** Shown while LEAH works. It does not count seconds: tokens are known only when the answer is complete. */
export function LeahWorkingIndicator({ label }: { label: string }) {
  return <div className="flex items-center gap-2 text-sm" role="status" aria-live="polite">
    <span className="flex h-7 items-center gap-1.5 rounded-full px-3 font-medium text-white shadow" style={{ background: LEAH_GRADIENT }}>
      <Timer className="h-3.5 w-3.5 animate-pulse" />{label}
    </span>
  </div>;
}

/** Seconds since LEAH started this answer, counted while it works. */
export function LeahGenerationTimer({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, []);
  const seconds = Math.max(0, (now - startedAt) / 1000);
  return <div className="flex items-center gap-2 text-sm" role="status" aria-live="polite">
    <span className="relative flex h-7 items-center gap-1.5 overflow-hidden rounded-full px-3 font-medium text-white shadow" style={{ background: LEAH_GRADIENT }}>
      <Timer className="h-3.5 w-3.5 animate-pulse" />
      <span className="tabular-nums">{seconds.toFixed(1)} s</span>
    </span>
  </div>;
}

export function formatDuration(ms: number): string {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}
