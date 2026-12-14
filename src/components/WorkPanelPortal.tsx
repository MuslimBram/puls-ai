import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLayoutPanels } from "@/lib/layoutPanels";

/** Renders its children inside the dashboard's right-hand work panel, while that panel is open. */
export function WorkPanelPortal({ children }: { children: ReactNode }) {
  const { panelOpen, panelAvailable } = useLayoutPanels();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setSlot(panelOpen && panelAvailable ? document.getElementById("work-panel-slot") : null);
  }, [panelOpen, panelAvailable]);
  return slot ? createPortal(children, slot) : null;
}
