import { useEffect, useRef, useState } from "react";

/**
 * The face of the "AI Help" button. With a mouse the eyes follow the pointer; on a screen
 * without one they look up, right, down and left on their own. Still when motion is reduced.
 */
export function BotEyes({ className }: { className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [look, setLook] = useState({ x: 0, y: 0 });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      const onMove = (event: PointerEvent) => {
        const box = ref.current?.getBoundingClientRect();
        if (!box) return;
        const dx = event.clientX - (box.left + box.width / 2);
        const dy = event.clientY - (box.top + box.height / 2);
        const distance = Math.hypot(dx, dy) || 1;
        const reach = Math.min(1, distance / 120);
        setLook({ x: (dx / distance) * reach, y: (dy / distance) * reach });
      };
      window.addEventListener("pointermove", onMove);
      return () => window.removeEventListener("pointermove", onMove);
    }
    const spots = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: 0 }];
    let i = 0;
    const timer = window.setInterval(() => { i = (i + 1) % spots.length; setLook(spots[i]); }, 900);
    return () => window.clearInterval(timer);
  }, []);

  const pupil = { transform: `translate(${look.x * 1.7}px, ${look.y * 1.7}px)`, transition: "transform 160ms ease-out" };
  return (
    <svg ref={ref} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <circle cx="8" cy="10.5" r="4.3" className="fill-primary-foreground" />
      <circle cx="16" cy="10.5" r="4.3" className="fill-primary-foreground" />
      <circle cx="8" cy="10.5" r="2" className="fill-primary" style={pupil} />
      <circle cx="16" cy="10.5" r="2" className="fill-primary" style={pupil} />
      <path d="M8.5 18.5c2 1.4 5 1.4 7 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
