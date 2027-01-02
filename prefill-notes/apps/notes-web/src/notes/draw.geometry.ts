import { type El, type Rect, type Side, type Pt, type Doc, type End, STUB, type Arrow, TEXT_SIZES, clamp, type View, MIN_K, MAX_K } from "./draw.model.ts";
import { byId } from "./draw.parse.ts";

export const rectOf = (e: El): Rect | null => (e.t === "box" || e.t === "sticky" || e.t === "image" || e.t === "file" ? { x: e.x, y: e.y, w: e.w, h: e.h } : null);

export function anchor(r: Rect, side: Side): Pt {
  switch (side) {
    case "top": return { x: r.x + r.w / 2, y: r.y };
    case "bottom": return { x: r.x + r.w / 2, y: r.y + r.h };
    case "left": return { x: r.x, y: r.y + r.h / 2 };
    case "right": return { x: r.x + r.w, y: r.y + r.h / 2 };
  }
}

/**
 * Which side of a rectangle an arrow end belongs on. Near an edge (or just outside one) it is the
 * edge the point is closest to. Deep inside the shape the point says nothing, so the side that faces
 * `from` (where the arrow comes from) wins, and with no `from` the direction from the centre does.
 */
export function nearestSide(r: Rect, p: Pt, from?: Pt): Side {
  const gap: [Side, number][] = [["left", p.x - r.x], ["right", r.x + r.w - p.x], ["top", p.y - r.y], ["bottom", r.y + r.h - p.y]];
  const [side, depth] = gap.reduce((a, b) => (b[1] < a[1] ? b : a));
  if (depth < Math.min(r.w, r.h) * 0.25) return side;
  const q = from ?? p;
  const dx = (q.x - (r.x + r.w / 2)) / (r.w / 2 || 1);
  const dy = (q.y - (r.y + r.h / 2)) / (r.h / 2 || 1);
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "bottom" : "top";
}

/** Where an arrow end really is: on its glued element if there is one, else where it was left. */
export function endPoint(d: Doc, e: End): Pt & { side?: Side } {
  const target = byId(d, e.to);
  const r = target && rectOf(target);
  if (r && e.side) return { ...anchor(r, e.side), side: e.side };
  return { x: e.x, y: e.y, side: undefined };
}

const NORMAL: Record<Side, [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

function clean(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.y === p.y) continue;
    const prev = out[out.length - 2];
    if (last && prev && ((prev.x === last.x && last.x === p.x) || (prev.y === last.y && last.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
}

/** Right-angled path from a to b. Leaves and arrives square to the sides it is glued to. */
export function route(a: Pt, sa: Side | undefined, b: Pt, sb: Side | undefined): Pt[] {
  const dot = (p: Pt, n: [number, number]) => p.x * n[0] + p.y * n[1];
  const pts: Pt[] = [a];
  let p = a;
  let q = b;
  let tail: Pt | null = null;
  if (sa && dot({ x: b.x - a.x, y: b.y - a.y }, NORMAL[sa]) <= 0) pts.push((p = { x: a.x + NORMAL[sa][0] * STUB, y: a.y + NORMAL[sa][1] * STUB }));
  if (sb && dot({ x: a.x - b.x, y: a.y - b.y }, NORMAL[sb]) <= 0) tail = q = { x: b.x + NORMAL[sb][0] * STUB, y: b.y + NORMAL[sb][1] * STUB };
  const ah = sa ? sa === "left" || sa === "right" : Math.abs(q.x - p.x) >= Math.abs(q.y - p.y);
  const bh = sb ? sb === "left" || sb === "right" : !ah;
  if (ah && !bh) pts.push({ x: q.x, y: p.y });
  else if (!ah && bh) pts.push({ x: p.x, y: q.y });
  else if (ah) {
    const mx = Math.round((p.x + q.x) / 2);
    pts.push({ x: mx, y: p.y }, { x: mx, y: q.y });
  } else {
    const my = Math.round((p.y + q.y) / 2);
    pts.push({ x: p.x, y: my }, { x: q.x, y: my });
  }
  if (tail) pts.push(tail);
  pts.push(b);
  return clean(pts);
}

export function arrowPath(d: Doc, a: Arrow): Pt[] {
  const s = endPoint(d, a.a);
  const e = endPoint(d, a.b);
  if (a.straight) return [{ x: s.x, y: s.y }, { x: e.x, y: e.y }];
  return route({ x: s.x, y: s.y }, s.side, { x: e.x, y: e.y }, e.side);
}

/** An SVG path through the points with each corner rounded off (radius `r`, less on short segments). */
export function roundedPath(pts: Pt[], r = 10): string {
  if (!pts.length) return "";
  const f = (n: number) => Math.round(n * 100) / 100;
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
    const l1 = Math.hypot(p1.x - p0.x, p1.y - p0.y), l2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const k = Math.min(r, l1 / 2, l2 / 2);
    if (k < 0.5) {
      d += `L${f(p1.x)} ${f(p1.y)}`;
      continue;
    }
    d += `L${f(p1.x + ((p0.x - p1.x) / l1) * k)} ${f(p1.y + ((p0.y - p1.y) / l1) * k)}Q${f(p1.x)} ${f(p1.y)} ${f(p1.x + ((p2.x - p1.x) / l2) * k)} ${f(p1.y + ((p2.y - p1.y) / l2) * k)}`;
  }
  const last = pts[pts.length - 1];
  return pts.length > 1 ? `${d}L${f(last.x)} ${f(last.y)}` : d;
}

/** A smooth curve through a hand-drawn stroke: quadratic curves between the midpoints of its samples. */
export function smoothPath(pts: Pt[]): string {
  if (!pts.length) return "";
  const f = (n: number) => Math.round(n * 100) / 100;
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) d += `Q${f(pts[i].x)} ${f(pts[i].y)} ${f((pts[i].x + pts[i + 1].x) / 2)} ${f((pts[i].y + pts[i + 1].y) / 2)}`;
  const last = pts[pts.length - 1];
  return pts.length > 1 ? `${d}L${f(last.x)} ${f(last.y)}` : d;
}

/** An open "V" arrowhead at the end of a path, as a stroked path (empty when the path has no direction). */
export function arrowHead(pts: Pt[], weight = 2): string {
  if (pts.length < 2) return "";
  const a = pts[pts.length - 1];
  let q = pts[pts.length - 2];
  for (let i = pts.length - 2; i >= 0 && Math.hypot(a.x - q.x, a.y - q.y) < 1; i--) q = pts[i];
  const ang = Math.atan2(a.y - q.y, a.x - q.x);
  const s = 11 + weight * 1.5;
  const wing = (da: number) => `${Math.round((a.x - s * Math.cos(ang + da)) * 100) / 100} ${Math.round((a.y - s * Math.sin(ang + da)) * 100) / 100}`;
  return `M${wing(0.5)}L${Math.round(a.x * 100) / 100} ${Math.round(a.y * 100) / 100}L${wing(-0.5)}`;
}

/** Midpoint of the longest segment, where an arrow's label sits. */
export function labelPoint(pts: Pt[]): Pt {
  let best = { len: -1, p: pts[0] ?? { x: 0, y: 0 } };
  for (let i = 1; i < pts.length; i++) {
    const len = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
    if (len > best.len) best = { len, p: { x: (pts[i].x + pts[i - 1].x) / 2, y: (pts[i].y + pts[i - 1].y) / 2 } };
  }
  return best.p;
}

export type Measure = (text: string, size: number, bold: boolean) => { w: number; h: number };

/** A rough text size for places with no DOM (tests, export); the board measures for real. */
export const estimate: Measure = (text, size, bold) => {
  const lines = text.split("\n");
  return { w: Math.max(...lines.map((l) => l.length), 1) * size * (bold ? 0.62 : 0.56), h: lines.length * size * 1.35 };
};

export function boundsOf(d: Doc, e: El, measure: Measure = estimate): Rect {
  const r = rectOf(e);
  if (r) return r;
  if (e.t === "text") {
    const m = measure(e.text || " ", TEXT_SIZES[e.size - 1], e.bold);
    return { x: e.x, y: e.y, w: m.w, h: m.h };
  }
  const pts: Pt[] = e.t === "pen" ? e.pts.reduce<Pt[]>((o, n, i, a) => (i % 2 ? o : (o.push({ x: n, y: a[i + 1] }), o)), []) : arrowPath(d, e as Arrow);
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function contentBounds(d: Doc, ids?: Iterable<string>, measure?: Measure): Rect | null {
  const want = ids ? new Set(ids) : null;
  const rs = d.els.filter((e) => !want || want.has(e.id)).map((e) => boundsOf(d, e, measure));
  if (!rs.length) return null;
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
}

const hits = (a: Rect, b: Rect) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;

/** Elements touching a rectangle (for marquee selection). */
export const within = (d: Doc, r: Rect, measure?: Measure): string[] => d.els.filter((e) => !e.locked && hits(boundsOf(d, e, measure), r)).map((e) => e.id);

function distToPath(pts: Pt[], p: Pt): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = dx || dy ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy), 0, 1) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return pts.length === 1 ? Math.hypot(p.x - pts[0].x, p.y - pts[0].y) : best;
}

/** The topmost element under a point; `tol` is the grab distance for thin things (in canvas units). */
export function hit(d: Doc, p: Pt, tol: number, measure?: Measure): string | null {
  for (let i = d.els.length - 1; i >= 0; i--) {
    const e = d.els[i];
    if (e.locked) continue;
    if (e.t === "arrow") {
      if (distToPath(arrowPath(d, e), p) <= tol) return e.id;
    } else if (e.t === "pen") {
      const pts: Pt[] = [];
      for (let j = 0; j + 1 < e.pts.length; j += 2) pts.push({ x: e.pts[j], y: e.pts[j + 1] });
      if (distToPath(pts, p) <= tol) return e.id;
    } else {
      const r = boundsOf(d, e, measure);
      if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return e.id;
    }
  }
  return null;
}

/** A side of a gluable element near a point, for snapping an arrow end onto it. */
export function glue(d: Doc, p: Pt, reach: number, skip?: string, from?: Pt): { to: string; side: Side } | null {
  for (let i = d.els.length - 1; i >= 0; i--) {
    const e = d.els[i];
    const r = rectOf(e);
    if (!r || e.id === skip) continue;
    if (p.x >= r.x - reach && p.x <= r.x + r.w + reach && p.y >= r.y - reach && p.y <= r.y + r.h + reach) return { to: e.id, side: nearestSide(r, p, from) };
  }
  return null;
}

/** Ramer–Douglas–Peucker: thin out a pen stroke without changing its shape much. */
export function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
  let far = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const dd = distToPath([pts[0], pts[pts.length - 1]], pts[i]);
    if (dd > far) (far = dd), (at = i);
  }
  if (far <= eps) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, at + 1), eps).slice(0, -1), ...simplify(pts.slice(at), eps)];
}

// ── the view (pan and zoom)

export function zoomAt(v: View, k: number, px: number, py: number): View {
  const nk = clamp(k, MIN_K, MAX_K);
  return { k: nk, x: px - ((px - v.x) * nk) / v.k, y: py - ((py - v.y) * nk) / v.k };
}

export function fitView(r: Rect | null, vw: number, vh: number, pad = 64, maxK = 1): View {
  if (!r || !vw || !vh) return { x: vw / 2, y: vh / 2, k: 1 };
  const k = clamp(Math.min((vw - pad * 2) / Math.max(r.w, 1), (vh - pad * 2) / Math.max(r.h, 1), maxK), MIN_K, MAX_K);
  return { k, x: vw / 2 - (r.x + r.w / 2) * k, y: vh / 2 - (r.y + r.h / 2) * k };
}
