import { type Doc, type El, type End, GRID, type Rect } from "./draw.model.ts";
import { endPoint, type Measure, contentBounds, boundsOf } from "./draw.geometry.ts";
import { byId } from "./draw.parse.ts";

const set = (d: Doc, f: (e: El) => El): Doc => ({ ...d, els: d.els.map(f) });

export const add = (d: Doc, el: El): Doc => ({ ...d, els: [...d.els, el] });

export function update<T extends El>(d: Doc, id: string, patch: Partial<T>): Doc {
  return set(d, (e) => (e.id === id ? ({ ...e, ...patch } as El) : e));
}

/** Delete elements. Arrows that were glued to them stay, now free where they were. */
export function remove(d: Doc, ids: Iterable<string>): Doc {
  const gone = new Set(ids);
  const before = d;
  const freed = set(d, (e) => {
    if (e.t !== "arrow") return e;
    const free = (end: End): End => (end.to && gone.has(end.to) ? { x: endPoint(before, end).x, y: endPoint(before, end).y } : end);
    return { ...e, a: free(e.a), b: free(e.b) };
  });
  return { ...freed, els: freed.els.filter((e) => !gone.has(e.id)) };
}

/** Move elements. An arrow moved by itself comes unglued; one moved with its boxes stays glued. */
export function move(d: Doc, ids: Iterable<string>, dx: number, dy: number): Doc {
  const mv = new Set(ids);
  const shift = (end: End): End => {
    if (end.to && mv.has(end.to)) return end;
    const p = endPoint(d, end);
    return { x: p.x + dx, y: p.y + dy };
  };
  return set(d, (e) => {
    if (!mv.has(e.id)) return e;
    switch (e.t) {
      case "pen": return { ...e, pts: e.pts.map((n, i) => n + (i % 2 ? dy : dx)) };
      case "arrow": return { ...e, a: shift(e.a), b: shift(e.b) };
      default: return { ...e, x: e.x + dx, y: e.y + dy };
    }
  });
}

export function setEnd(d: Doc, id: string, which: "a" | "b", end: End): Doc {
  return set(d, (e) => (e.id === id && e.t === "arrow" ? { ...e, [which]: end } : e));
}

/** Copies with new ids; arrows between copied elements stay glued to the copies. */
export function duplicate(d: Doc, ids: Iterable<string>, newId: () => string, offset = GRID * 2): { doc: Doc; ids: string[] } {
  const src = new Set(ids);
  const map = new Map<string, string>();
  for (const e of d.els) if (src.has(e.id)) map.set(e.id, newId());
  const copies: El[] = [];
  for (const e of d.els) {
    if (!src.has(e.id)) continue;
    const id = map.get(e.id)!;
    if (e.t === "arrow") {
      const end = (n: End): End => (n.to && map.has(n.to) ? { ...n, to: map.get(n.to) } : { x: endPoint(d, n).x + offset, y: endPoint(d, n).y + offset });
      copies.push({ ...e, id, a: end(e.a), b: end(e.b) });
    } else if (e.t === "pen") copies.push({ ...e, id, pts: e.pts.map((n) => n + offset) });
    else copies.push({ ...e, id, x: e.x + offset, y: e.y + offset });
  }
  return { doc: { ...d, els: [...d.els, ...copies]}, ids: copies.map((c) => c.id) };
}

export function reorder(d: Doc, ids: Iterable<string>, to: "front" | "back"): Doc {
  const pick = new Set(ids);
  const a = d.els.filter((e) => pick.has(e.id));
  const rest = d.els.filter((e) => !pick.has(e.id));
  return { ...d, els: to === "front" ? [...rest, ...a] : [...a, ...rest] };
}

// ── groups, lock, style, align

/** The ids plus everything grouped with any of them. */
export function withGroups(d: Doc, ids: Iterable<string>): string[] {
  const want = new Set(ids);
  const groups = new Set(d.els.filter((e) => want.has(e.id) && e.group).map((e) => e.group));
  return d.els.filter((e) => want.has(e.id) || (e.group && groups.has(e.group))).map((e) => e.id);
}

/** Apply the same property changes to several elements (those the property makes sense for). */
export function restyle(d: Doc, ids: Iterable<string>, patch: Record<string, unknown>): Doc {
  const pick = new Set(ids);
  return set(d, (e) => {
    if (!pick.has(e.id)) return e;
    const next: Record<string, unknown> = { ...e };
    for (const [k, v] of Object.entries(patch)) {
      const ok =
        k === "locked" || k === "color" ? e.t !== "sticky" && e.t !== "image" && e.t !== "file" || k === "locked"
        : k === "fill" || k === "shape" || k === "style" ? e.t === "box"
        : k === "weight" ? e.t === "box" || e.t === "pen" || e.t === "arrow"
        : k === "dashed" || k === "head" || k === "straight" ? e.t === "arrow"
        : k === "size" || k === "bold" ? e.t === "text"
        : false;
      if (!ok) continue;
      if (v === undefined || v === false && (k === "locked" || k === "straight")) delete next[k];
      else next[k] = v;
    }
    return next as unknown as El;
  });
}

export function group(d: Doc, ids: Iterable<string>, gid: string): Doc {
  const pick = new Set(ids);
  return pick.size < 2 ? d : set(d, (e) => (pick.has(e.id) ? { ...e, group: gid } : e));
}

export function ungroup(d: Doc, ids: Iterable<string>): Doc {
  const pick = new Set(withGroups(d, ids));
  return set(d, (e) => {
    if (!pick.has(e.id) || !e.group) return e;
    const { group: _g, ...rest } = e;
    return rest as El;
  });
}

export type Align = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Line elements up along an edge or centre of their combined box. Arrows stay glued; free ones move too. */
export function align(d: Doc, ids: Iterable<string>, how: Align, measure?: Measure): Doc {
  const pick = [...ids];
  const all = contentBounds(d, pick, measure);
  if (!all || pick.length < 2) return d;
  let out = d;
  for (const id of pick) {
    const e = byId(d, id);
    if (!e || e.t === "arrow") continue;
    const r = boundsOf(d, e, measure);
    const dx = how === "left" ? all.x - r.x : how === "right" ? all.x + all.w - r.x - r.w : how === "center" ? all.x + all.w / 2 - r.x - r.w / 2 : 0;
    const dy = how === "top" ? all.y - r.y : how === "bottom" ? all.y + all.h - r.y - r.h : how === "middle" ? all.y + all.h / 2 - r.y - r.h / 2 : 0;
    if (dx || dy) out = move(out, [id], Math.round(dx), Math.round(dy));
  }
  return out;
}

/** Even gaps between elements along an axis (three or more). */
export function distribute(d: Doc, ids: Iterable<string>, axis: "x" | "y", measure?: Measure): Doc {
  const els = [...ids].map((id) => byId(d, id)).filter((e): e is El => !!e && e.t !== "arrow");
  if (els.length < 3) return d;
  const rs = els.map((e) => ({ e, r: boundsOf(d, e, measure) })).sort((a, b) => (axis === "x" ? a.r.x - b.r.x : a.r.y - b.r.y));
  const size = (r: Rect) => (axis === "x" ? r.w : r.h);
  const start = axis === "x" ? rs[0].r.x : rs[0].r.y;
  const end = axis === "x" ? rs.at(-1)!.r.x + rs.at(-1)!.r.w : rs.at(-1)!.r.y + rs.at(-1)!.r.h;
  const gap = (end - start - rs.reduce((n, { r }) => n + size(r), 0)) / (rs.length - 1);
  let at = start, out = d;
  for (const { e, r } of rs) {
    const delta = Math.round(at - (axis === "x" ? r.x : r.y));
    if (delta) out = move(out, [e.id], axis === "x" ? delta : 0, axis === "y" ? delta : 0);
    at += size(r) + gap;
  }
  return out;
}

// ── words, for search and the status bar

export function textOf(d: Doc): string {
  const out: string[] = [];
  for (const e of d.els) {
    if (e.t === "box") out.push(e.title, e.sub);
    else if (e.t === "sticky" || e.t === "text") out.push(e.text);
    else if (e.t === "arrow") out.push(e.label);
    else if (e.t === "file") out.push(e.name);
  }
  return out.filter(Boolean).join("\n");
}
