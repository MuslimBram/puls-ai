import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Timer } from "lucide-react";

// LEAH's own look: the Pulse AI green running into red, with a gold edge.
const LEAH_GRADIENT = "linear-gradient(135deg, #16a34a 0%, #65a30d 35%, #dc2626 100%)";

export const leahMessageId = (index: number) => `leah-msg-${index}`;

/** The nearest scrolling ancestor (the dashboard's <main>), or the page itself. */
function scrollParent(el: HTMLElement | null): HTMLElement | Window {
  let node = el?.parentElement ?? null;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return window;
}

type Item = { index: number; text: string };

/**
 * Beside the LEAH chat: how far down the conversation you are, a link to each
 * of your requests (the current one marked "n/total"), and a button back up.
 */
export function LeahChatNavigator({ items, anchorRef }: { items: Item[]; anchorRef: React.RefObject<HTMLElement> }) {
  const [progress, setProgress] = useState(0);
  const [showUp, setShowUp] = useState(false);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const scroller = useRef<HTMLElement | Window | null>(null);

  const update = useCallback(() => {
    const s = scroller.current;
    if (!s) return;
    const top = s instanceof Window ? window.scrollY : s.scrollTop;
    const max = s instanceof Window ? document.documentElement.scrollHeight - window.innerHeight : s.scrollHeight - s.clientHeight;
    setProgress(max > 0 ? Math.min(1, Math.max(0, top / max)) : 0);
    setShowUp(top > 300);
    // The current request: the last one whose top has passed a third of the view.
    const limit = window.innerHeight / 3;
    let current = -1;
    items.forEach((item, i) => {
      const el = document.getElementById(leahMessageId(item.index));
      if (el && el.getBoundingClientRect().top <= limit) current = i;
    });
    setActive(current === -1 && items.length ? 0 : current);
  }, [items]);

  useEffect(() => {
    const s = scrollParent(anchorRef.current);
    scroller.current = s;
    update();
    s.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => { s.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [anchorRef, update, items.length]);

  const goTo = (index: number) => document.getElementById(leahMessageId(index))?.scrollIntoView({ behavior: "smooth", block: "start" });
  const goUp = () => {
    const s = scroller.current;
    if (s instanceof Window || !s) window.scrollTo({ top: 0, behavior: "smooth" });
    else s.scrollTo({ top: 0, behavior: "smooth" });
  };

  return <>
    {items.length > 0 && <nav
      aria-label="Kërkesat në këtë bisedë"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      className="fixed right-3 top-1/2 z-40 hidden -translate-y-1/2 lg:flex"
    >
      {/* How far down the conversation */}
      <div className="mr-2 flex w-1.5 flex-col overflow-hidden rounded-full bg-muted" style={{ height: Math.min(260, 40 + items.length * 28) }} title={`${Math.round(progress * 100)}%`}>
        <div className="w-full rounded-full transition-[height] duration-150" style={{ height: `${Math.max(6, progress * 100)}%`, background: LEAH_GRADIENT }} />
      </div>
      <ol className={`max-h-[60vh] space-y-1 overflow-y-auto rounded-2xl border border-border/60 bg-background/90 p-2 shadow-xl backdrop-blur transition-all ${open ? "w-64" : "w-10"}`}>
        {items.map((item, i) => (
          <li key={item.index}>
            <button
              type="button"
              onClick={() => goTo(item.index)}
              className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-muted ${i === active ? "text-primary" : "text-muted-foreground"}`}
              title={item.text}
            >
              {open && <span className="min-w-0 flex-1 truncate">
                {i === active && <span className="mr-1 rounded px-1 text-[10px] font-semibold text-white" style={{ background: LEAH_GRADIENT }}>{i + 1}/{items.length}</span>}
                {item.text}
              </span>}
              <span className={`h-0.5 shrink-0 rounded-full ${i === active ? "w-4" : "w-2.5 bg-muted-foreground/50"}`} style={i === active ? { background: LEAH_GRADIENT } : undefined} />
            </button>
          </li>
        ))}
      </ol>
    </nav>}
    {showUp && <button
      type="button"
      onClick={goUp}
      aria-label="Kthehu në fillim të bisedës"
      className="fixed bottom-24 right-4 z-40 flex items-center gap-1 rounded-xl border-b-4 border-yellow-400 px-3 py-2 text-sm font-bold text-white shadow-lg transition-transform hover:-translate-y-0.5"
      style={{ background: LEAH_GRADIENT }}
    >
      <ArrowUp className="h-4 w-4" />UP
    </button>}
  </>;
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
      LEAH po gjeneron
      <span className="tabular-nums">{seconds.toFixed(1)} s</span>
    </span>
  </div>;
}

export function formatDuration(ms: number): string {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}
