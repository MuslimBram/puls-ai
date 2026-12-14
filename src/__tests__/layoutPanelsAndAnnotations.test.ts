import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  closePanelPage, getLayoutPanels, openPanelPage, resetLayoutPanelsForTests, setMenuHidden, setWorkPanelOpen, toggleMenu, toggleWorkPanel,
} from "../lib/layoutPanels";
import { canRedo, canUndo, commit, emptyHistory, hitTest, moveShape, redo, undo, type Shape } from "../lib/annotationHistory";

describe("layout panels", () => {
  it("opens a page inside the work panel and closes it again", () => {
    expect(getLayoutPanels().panelPage).toBeNull();
    openPanelPage("/leah/plugins");
    expect(getLayoutPanels()).toMatchObject({ panelOpen: true, panelPage: "/leah/plugins" });
    closePanelPage();
    expect(getLayoutPanels().panelPage).toBeNull();
    expect(getLayoutPanels().panelOpen).toBe(true);
  });

  beforeEach(() => {
    // An in-memory store, so the test does not depend on the runner's own localStorage.
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, v); },
      removeItem: (k: string) => { data.delete(k); },
      clear: () => data.clear(),
    });
    resetLayoutPanelsForTests();
  });

  it("starts with the menu visible and the work panel closed", () => {
    expect(getLayoutPanels()).toMatchObject({ menuHidden: false, panelOpen: false });
  });

  it("remembers the choices in this browser", () => {
    setMenuHidden(true);
    setWorkPanelOpen(true);
    resetLayoutPanelsForTests();
    expect(getLayoutPanels()).toMatchObject({ menuHidden: true, panelOpen: true });
  });

  it("toggles and keeps the snapshot stable when nothing changes", () => {
    toggleMenu();
    expect(getLayoutPanels().menuHidden).toBe(true);
    toggleMenu();
    expect(getLayoutPanels().menuHidden).toBe(false);
    toggleWorkPanel();
    const before = getLayoutPanels();
    setWorkPanelOpen(true);
    expect(getLayoutPanels()).toBe(before);
  });
});

describe("annotation history", () => {
  const rect = (id: string, x = 10, y = 10): Shape => ({ id, kind: "rect", color: "#fff", width: 4, x, y, w: 50, h: 30 });

  it("undoes and redoes each step", () => {
    let h = commit(emptyHistory(), [rect("a")]);
    h = commit(h, [rect("a"), rect("b", 100, 100)]);
    expect(h.present).toHaveLength(2);
    h = undo(h);
    expect(h.present).toHaveLength(1);
    expect(canRedo(h)).toBe(true);
    h = redo(h);
    expect(h.present).toHaveLength(2);
    expect(canRedo(h)).toBe(false);
  });

  it("drops the redo steps after a new change", () => {
    let h = commit(emptyHistory(), [rect("a")]);
    h = undo(h);
    h = commit(h, [rect("c")]);
    expect(canRedo(h)).toBe(false);
    expect(canUndo(h)).toBe(true);
  });

  it("does nothing when there is nothing to undo", () => {
    const h = emptyHistory();
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
  });

  it("picks the top-most shape and moves shapes of every kind", () => {
    const shapes: Shape[] = [rect("under"), rect("over")];
    expect(hitTest(shapes, { x: 20, y: 20 })?.id).toBe("over");
    expect(hitTest(shapes, { x: 400, y: 400 })).toBeNull();
    const pen: Shape = { id: "p", kind: "pen", color: "#000", width: 2, points: [{ x: 0, y: 0 }, { x: 5, y: 5 }] };
    expect(moveShape(pen, 10, 20)).toMatchObject({ points: [{ x: 10, y: 20 }, { x: 15, y: 25 }] });
    expect(moveShape(rect("r"), 1, 2)).toMatchObject({ x: 11, y: 12 });
  });
});
