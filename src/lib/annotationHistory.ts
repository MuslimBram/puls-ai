export type Point = { x: number; y: number };
export type Shape =
  | { id: string; kind: "pen"; color: string; width: number; points: Point[] }
  | { id: string; kind: "rect"; color: string; width: number; x: number; y: number; w: number; h: number }
  | { id: string; kind: "text"; color: string; size: number; x: number; y: number; text: string };

export type History = { past: Shape[][]; present: Shape[]; future: Shape[][] };

export const emptyHistory = (): History => ({ past: [], present: [], future: [] });

/** Every change (draw, move, delete) is one step that can be undone. */
export function commit(history: History, next: Shape[]): History {
  return { past: [...history.past, history.present], present: next, future: [] };
}

export function undo(history: History): History {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redo(history: History): History {
  if (history.future.length === 0) return history;
  const [next, ...rest] = history.future;
  return { past: [...history.past, history.present], present: next, future: rest };
}

export const canUndo = (history: History) => history.past.length > 0;
export const canRedo = (history: History) => history.future.length > 0;

export function moveShape(shape: Shape, dx: number, dy: number): Shape {
  if (shape.kind === "pen") return { ...shape, points: shape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
  return { ...shape, x: shape.x + dx, y: shape.y + dy };
}

export function shapeBounds(shape: Shape): { x: number; y: number; w: number; h: number } {
  if (shape.kind === "rect") {
    return { x: Math.min(shape.x, shape.x + shape.w), y: Math.min(shape.y, shape.y + shape.h), w: Math.abs(shape.w), h: Math.abs(shape.h) };
  }
  if (shape.kind === "text") {
    return { x: shape.x, y: shape.y - shape.size, w: Math.max(shape.text.length, 1) * shape.size * 0.6, h: shape.size * 1.2 };
  }
  const xs = shape.points.map((p) => p.x);
  const ys = shape.points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The top-most shape under the point (a few pixels of tolerance so thin lines can be picked). */
export function hitTest(shapes: Shape[], point: Point, tolerance = 8): Shape | null {
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    const b = shapeBounds(shapes[i]);
    if (point.x >= b.x - tolerance && point.x <= b.x + b.w + tolerance && point.y >= b.y - tolerance && point.y <= b.y + b.h + tolerance) {
      return shapes[i];
    }
  }
  return null;
}
