import type { Mark, Point } from "./model";
export function contains(path: Point[], [x, y]: Point) {
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const [a, b] = path[i],
      [c, d] = path[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside;
  }
  return inside;
}
export function bounds(marks: Mark[]) {
  let x = 1000,
    y = 1000,
    right = 0,
    bottom = 0;
  for (const m of marks)
    for (const [a, b] of m.points || []) {
      x = Math.min(a, x);
      y = Math.min(b, y);
      right = Math.max(a, right);
      bottom = Math.max(b, bottom);
    }
  return { x, y, right, bottom };
}
export function transformGroup(marks: Mark[], dx: number, dy: number, scale = 1) {
  const { x, y, right, bottom } = bounds(marks);
  const factor = Math.min(scale, 1000 / Math.max(1, right - x, bottom - y));
  const left = Math.max(0, Math.min(x + dx, 1000 - (right - x) * factor));
  const top = Math.max(0, Math.min(y + dy, 1000 - (bottom - y) * factor));
  return marks.map((m) => ({
    ...m,
    points: m.points!.map(([a, b]): Point => [left + (a - x) * factor, top + (b - y) * factor]),
  }));
}
