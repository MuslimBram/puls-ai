import { useEffect, useSyncExternalStore } from "react";

/**
 * Shared state for the two side areas of the dashboard:
 *  - the left menu (can be hidden on desktop),
 *  - the right "work" panel (only exists on pages that register one, e.g. LEAH).
 * Both choices are remembered in this browser.
 */
const MENU_KEY = "pulse.layout.menuHidden";
const PANEL_KEY = "pulse.layout.workPanelOpen";

export type LayoutPanelsState = {
  menuHidden: boolean;
  panelOpen: boolean;
  panelAvailable: boolean;
};

function readFlag(key: string): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* private mode: the choice just is not remembered */
  }
}

let state: LayoutPanelsState = {
  menuHidden: readFlag(MENU_KEY),
  panelOpen: readFlag(PANEL_KEY),
  panelAvailable: false,
};
const listeners = new Set<() => void>();

function update(patch: Partial<LayoutPanelsState>) {
  const next = { ...state, ...patch };
  if (next.menuHidden === state.menuHidden && next.panelOpen === state.panelOpen && next.panelAvailable === state.panelAvailable) return;
  state = next;
  listeners.forEach((listener) => listener());
}

export function getLayoutPanels(): LayoutPanelsState {
  return state;
}

export function subscribeLayoutPanels(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setMenuHidden(hidden: boolean) {
  writeFlag(MENU_KEY, hidden);
  update({ menuHidden: hidden });
}

export function setWorkPanelOpen(open: boolean) {
  writeFlag(PANEL_KEY, open);
  update({ panelOpen: open });
}

export function toggleMenu() { setMenuHidden(!state.menuHidden); }
export function toggleWorkPanel() { setWorkPanelOpen(!state.panelOpen); }

export function useLayoutPanels(): LayoutPanelsState {
  return useSyncExternalStore(subscribeLayoutPanels, getLayoutPanels, getLayoutPanels);
}

/** A page calls this to say "I have a work panel", which makes the header button appear. */
export function useRegisterWorkPanel(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    update({ panelAvailable: true });
    return () => update({ panelAvailable: false });
  }, [enabled]);
}

/** Test helper: reload the remembered choices and forget availability. */
export function resetLayoutPanelsForTests() {
  state = { menuHidden: readFlag(MENU_KEY), panelOpen: readFlag(PANEL_KEY), panelAvailable: false };
  listeners.forEach((listener) => listener());
}
