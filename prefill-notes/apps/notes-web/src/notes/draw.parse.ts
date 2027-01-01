import { clamp, type End, type Doc, emptyDoc, type El, type Weight, type Shape, HEX } from "./draw.model.ts";

const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, -1e6, 1e6) : d);

const str = (v: unknown) => (typeof v === "string" ? v : "");

const SIDES = new Set(["top", "right", "bottom", "left"]);

function readEnd(v: any): End {
  const e: End = { x: num(v?.x), y: num(v?.y) };
  if (typeof v?.to === "string") e.to = v.to.slice(0, 64);
  if (SIDES.has(v?.side)) e.side = v.side;
  return e;
}

/** Defensive: anything that isn't a drawing becomes an empty one, bad elements are dropped. */
export function parse(body: string): Doc {
  let raw: any;
  try {
    raw = JSON.parse(body);
  } catch {
    return emptyDoc();
  }
  if (!raw || !Array.isArray(raw.els)) return emptyDoc();
  const seen = new Set<string>();
  const els: El[] = [];
  for (const v of raw.els) {
    if (!v || typeof v.id !== "string" || !v.id || v.id.length > 64 || seen.has(v.id)) continue;
    const id = v.id as string;
    let el: El | null = null;
    switch (v.t) {
      case "box":
        el = { t: "box", id, x: num(v.x), y: num(v.y), w: clamp(num(v.w, 160), 24, 5000), h: clamp(num(v.h, 72), 24, 5000), title: str(v.title), sub: str(v.sub), style: v.style === "dark" || v.style === "dashed" ? v.style : "plain" };
        break;
      case "sticky":
        el = { t: "sticky", id, x: num(v.x), y: num(v.y), w: clamp(num(v.w, 240), 64, 5000), h: clamp(num(v.h, 112), 48, 5000), text: str(v.text) };
        break;
      case "text":
        el = { t: "text", id, x: num(v.x), y: num(v.y), text: str(v.text), size: v.size === 1 || v.size === 3 ? v.size : 2, bold: v.bold === true };
        break;
      case "pen":
        if (Array.isArray(v.pts) && v.pts.length >= 4) el = { t: "pen", id, pts: v.pts.map((n: unknown) => num(n)).filter((_: number, i: number, a: number[]) => i < a.length - (a.length % 2)) };
        break;
      case "arrow":
        el = { t: "arrow", id, a: readEnd(v.a), b: readEnd(v.b), label: str(v.label), dashed: v.dashed === true, head: v.head !== false };
        break;
      case "file":
        if (typeof v.blob === "string" && v.blob) el = { t: "file", id, x: num(v.x), y: num(v.y), w: clamp(num(v.w, 240), 120, 2000), h: clamp(num(v.h, 32), 28, 2000), blob: v.blob.slice(0, 64), name: str(v.name).slice(0, 200), mime: str(v.mime).slice(0, 100), ...(v.embed === true ? { embed: true } : {}) };
        break;
      case "image":
        if (typeof v.blob === "string" && v.blob) el = { t: "image", id, x: num(v.x), y: num(v.y), w: clamp(num(v.w, 200), 16, 50000), h: clamp(num(v.h, 150), 16, 50000), blob: v.blob.slice(0, 64) };
        break;
    }
    if (el) {
      const x = el as El & { color?: string; fill?: string; weight?: Weight; shape?: Shape; group?: string; locked?: boolean; straight?: boolean };
      if (typeof v.color === "string" && HEX.test(v.color) && el.t !== "sticky" && el.t !== "image" && el.t !== "file") x.color = v.color;
      if (typeof v.fill === "string" && HEX.test(v.fill) && el.t === "box") x.fill = v.fill;
      if ((v.weight === 1 || v.weight === 4) && (el.t === "box" || el.t === "pen" || el.t === "arrow")) x.weight = v.weight;
      if ((v.shape === "ellipse" || v.shape === "diamond") && el.t === "box") x.shape = v.shape;
      if (v.straight === true && el.t === "arrow") x.straight = true;
      if (typeof v.group === "string" && v.group) x.group = v.group.slice(0, 64);
      if (v.locked === true) x.locked = true;
      seen.add(id);
      els.push(el);
    }
  }
  return { v: 1, els };
}

export const serialize = (d: Doc): string => JSON.stringify(d);

export const byId = (d: Doc, id: string | undefined): El | undefined => (id ? d.els.find((e) => e.id === id) : undefined);
