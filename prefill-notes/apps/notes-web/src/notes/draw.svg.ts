import { type Measure, estimate, contentBounds, smoothPath, arrowPath, roundedPath, arrowHead, labelPoint } from "./draw.geometry.ts";
import { type Doc, TEXT_SIZES, type Pt } from "./draw.model.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Break text into lines no wider than `width`, the way the board wraps a note (words kept whole). */
export function wrap(text: string, width: number, size: number, measure: Measure = estimate): string {
  return text
    .split("\n")
    .map((line) => {
      const out: string[] = [];
      let cur = "";
      for (const word of line.split(" ")) {
        const next = cur ? `${cur} ${word}` : word;
        if (cur && measure(next, size, false).w > width) {
          out.push(cur);
          cur = word;
        } else cur = next;
      }
      out.push(cur);
      return out.join("\n");
    })
    .join("\n");
}

/** A standalone SVG of the drawing (black on white, whatever the theme). */
/** Wait for this drawing's pictures before rendering a downloadable SVG or PNG. */
export async function exportSvg(d: Doc, read: (id: string) => Promise<string | undefined>): Promise<{ svg: string } | { missing: number }> {
  const ids = new Set(d.els.flatMap((e) => e.t === "image" ? [e.blob] : []));
  const pictures = new Map<string, string>();
  await Promise.all(Array.from(ids, async (id) => {
    const url = await read(id);
    if (url?.startsWith("data:image/")) pictures.set(id, url);
  }));
  if (pictures.size !== ids.size) return { missing: ids.size - pictures.size };
  return { svg: toSvg(d, 24, (id) => pictures.get(id)) };
}

/** `images` turns an image record id into its data URL. */
export function toSvg(d: Doc, pad = 24, images: (blob: string) => string | undefined = () => undefined): string {
  const b = contentBounds(d) ?? { x: 0, y: 0, w: 100, h: 60 };
  const X = b.x - pad, Y = b.y - pad, W = b.w + pad * 2, H = b.h + pad * 2;
  const f = 'font-family="system-ui, sans-serif"';
  const parts: string[] = [];
  const lines = (txt: string, x: number, y: number, size: number, extra = "") =>
    txt.split("\n").map((l, i) => `<text x="${x}" y="${y + size * 1.3 * (i + 1)}" font-size="${size}" ${f} ${extra}>${esc(l)}</text>`).join("");
  for (const e of d.els) {
    if (e.t === "box") {
      const dark = e.style === "dark";
      const ink = e.color ?? "#000";
      const fill = e.fill ?? (dark ? ink : "#fff");
      const sw = e.weight ?? 2;
      const dash = e.style === "dashed" ? ' stroke-dasharray="6 5"' : "";
      const st = `stroke="${ink}" stroke-width="${sw}" stroke-linejoin="round"${dash}`;
      parts.push(
        e.shape === "ellipse" ? `<ellipse cx="${e.x + e.w / 2}" cy="${e.y + e.h / 2}" rx="${e.w / 2}" ry="${e.h / 2}" fill="${fill}" ${st}/>`
        : e.shape === "diamond" ? `<polygon points="${e.x + e.w / 2},${e.y} ${e.x + e.w},${e.y + e.h / 2} ${e.x + e.w / 2},${e.y + e.h} ${e.x},${e.y + e.h / 2}" fill="${fill}" ${st}/>`
        : `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="10" fill="${fill}" ${st}/>`,
      );
      const cx = e.shape ? e.x + e.w / 2 : e.x + 16, anchorAttr = e.shape ? ' text-anchor="middle"' : "";
      const ty = e.shape ? e.y + e.h / 2 - (e.sub ? 14 : 8) : e.y + 6;
      const textInk = e.fill ? "#1e1e1e" : dark ? "#fff" : "#000";
      const room = e.shape ? e.w * 0.62 : e.w - 32;
      const title = wrap(e.title, room, 16);
      const rows = title.split("\n").length;
      const top = e.shape ? e.y + e.h / 2 - (rows * 16 * 1.3) / 2 - (e.sub ? 10 : 4) : ty;
      parts.push(lines(title, cx, top, 16, `font-weight="600" fill="${textInk}"${anchorAttr}`));
      if (e.sub) parts.push(lines(wrap(e.sub, room, 12), cx, top + rows * 16 * 1.3 + 4, 12, `fill="${e.fill ? "#444" : dark ? "#ddd" : "#666"}"${anchorAttr}`));
    } else if (e.t === "sticky") {
      parts.push(`<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="6" fill="#ffec99" stroke="#00000022" stroke-width="1"/>`);
      parts.push(lines(wrap(e.text, e.w - 28, 15), e.x + 14, e.y + 6, 15, 'fill="#1e1e1e"'));
    } else if (e.t === "text") {
      parts.push(lines(e.text, e.x, e.y - 2, TEXT_SIZES[e.size - 1], `fill="${e.color ?? "#000"}"${e.bold ? ' font-weight="700"' : ""}`));
    } else if (e.t === "pen") {
      const p: Pt[] = [];
      for (let i = 0; i + 1 < e.pts.length; i += 2) p.push({ x: e.pts[i], y: e.pts[i + 1] });
      parts.push(`<path d="${smoothPath(p)}" fill="none" stroke="${e.color ?? "#000"}" stroke-width="${(e.weight ?? 2) * 1.25}" stroke-linejoin="round" stroke-linecap="round"/>`);
    } else if (e.t === "arrow") {
      const pts = arrowPath(d, e);
      const ink = e.color ?? "#000", w = e.weight ?? 2;
      parts.push(`<path d="${roundedPath(pts)}" fill="none" stroke="${ink}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${e.dashed ? ' stroke-dasharray="7 6"' : ""}/>`);
      if (e.head && pts.length > 1) parts.push(`<path d="${arrowHead(pts, w)}" fill="none" stroke="${ink}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`);
      if (e.label) {
        const m = labelPoint(pts);
        parts.push(`<text x="${m.x}" y="${m.y + 4}" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace" fill="#000" paint-order="stroke" stroke="#fff" stroke-width="8">${esc(e.label)}</text>`);
      }
    } else if (e.t === "file") {
      parts.push(`<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="#fff" stroke="#000" stroke-width="1.5"/>`);
      parts.push(`<text x="${e.x + 14}" y="${e.y + e.h / 2 + 4}" font-size="13" font-family="ui-monospace, monospace" fill="#000">${esc(e.name.length > 30 ? e.name.slice(0, 29) + "…" : e.name)}</text>`);
    } else if (e.t === "image") {
      const src = images(e.blob);
      if (src && src.startsWith("data:image/")) parts.push(`<image x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" href="${esc(src)}"/>`);
      else parts.push(`<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="none" stroke="#000" stroke-dasharray="4 4"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${X} ${Y} ${W} ${H}" width="${W}" height="${H}"><rect x="${X}" y="${Y}" width="${W}" height="${H}" fill="#fff"/>${parts.join("")}</svg>`;
}
