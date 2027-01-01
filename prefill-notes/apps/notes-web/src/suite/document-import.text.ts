import type { JSONContent } from "@tiptap/core";
import { type TextTransform, type Mark, paragraph } from "./document-import.primitives.ts";
import { SUPPORTED_MEDIA_EXT } from "./document-import.archive.ts";

export function cleanFontFamily(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/["']/g, "").trim();
  if (!cleaned || cleaned.length > 80) return undefined;
  return /^[A-Za-z0-9 ,._-]+$/.test(cleaned) ? cleaned : undefined;
}

export function normalizePt(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1).replace(/\.0$/, "")}pt`;
}

export function cleanFontSize(raw?: string): string | undefined {
  if (!raw) return undefined;
  const m = /^(\d+(?:\.\d+)?)(pt|px)$/i.exec(raw.trim());
  if (!m) return undefined;
  const value = Number(m[1]);
  const pt = m[2].toLowerCase() === "px" ? Math.round(value * 0.75 * 2) / 2 : value;
  if (!Number.isFinite(pt) || pt < 6 || pt > 96) return undefined;
  return normalizePt(pt);
}

export function parseCssColor(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (/^#[\da-f]{6}$/.test(s)) return s;
  if (/^#[\da-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([\d.]+))?\s*\)$/.exec(s);
  if (rgb) {
    if (rgb[4] !== undefined && Number(rgb[4]) === 0) return undefined;
    const hex = (v: string) => Math.max(0, Math.min(255, Number(v))).toString(16).padStart(2, "0");
    return `#${hex(rgb[1])}${hex(rgb[2])}${hex(rgb[3])}`;
  }
  return undefined;
}

export function formatMark(attrs: {
  fontFamily?: string;
  fontSize?: string;
  color?: string;
  backgroundColor?: string;
  textTransform?: TextTransform;
}): Mark[] {
  const clean: Record<string, string> = {};
  const family = cleanFontFamily(attrs.fontFamily);
  if (family) clean.fontFamily = family;
  const size = cleanFontSize(attrs.fontSize);
  if (size) clean.fontSize = size;
  const color = parseCssColor(attrs.color);
  if (color) clean.color = color;
  const bg = parseCssColor(attrs.backgroundColor);
  if (bg) clean.backgroundColor = bg;
  if (attrs.textTransform && ["uppercase", "lowercase", "capitalize", "small-caps"].includes(attrs.textTransform)) {
    clean.textTransform = attrs.textTransform;
  }
  return Object.keys(clean).length ? [{ type: "docTextFormat", attrs: clean }] : [];
}

export function addMark(marks: Mark[], type: string, attrs?: Record<string, unknown>): Mark[] {
  return [...marks.filter((m) => m.type !== type), { type, ...(attrs ? { attrs } : {}) }];
}

export function mergeDocTextFormat(marks: Mark[], patch: {
  fontFamily?: string;
  fontSize?: string;
  color?: string;
  backgroundColor?: string;
  textTransform?: TextTransform;
}): Mark[] {
  const prev = marks.find((m) => m.type === "docTextFormat")?.attrs as Record<string, string> | undefined;
  const next = formatMark({
    fontFamily: patch.fontFamily ?? prev?.fontFamily,
    fontSize: patch.fontSize ?? prev?.fontSize,
    color: patch.color ?? prev?.color,
    backgroundColor: patch.backgroundColor ?? prev?.backgroundColor,
    textTransform: (patch.textTransform ?? prev?.textTransform) as TextTransform | undefined,
  });
  return next.length ? [...marks.filter((m) => m.type !== "docTextFormat"), ...next] : marks.filter((m) => m.type !== "docTextFormat");
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function detectImageMime(path: string, bytes: Uint8Array): string | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return SUPPORTED_MEDIA_EXT[ext];
}

export function resolveZipPath(baseDir: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1).toLowerCase();
  const parts = `${baseDir}/${target}`.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/").toLowerCase();
}

// --- List nesting ---
export type ListBlock = { node: JSONContent; list?: { kind: "bulletList" | "orderedList"; level: number } };

export function withLists(blocks: ListBlock[]): JSONContent[] {
  let i = 0;
  function list(level: number, kind: "bulletList" | "orderedList"): JSONContent {
    const items: JSONContent[] = [];
    while (i < blocks.length) {
      const b = blocks[i];
      if (!b.list || b.list.level < level || (b.list.level === level && b.list.kind !== kind)) break;
      if (b.list.level > level) {
        if (!items.length) break;
        items[items.length - 1].content!.push(list(b.list.level, b.list.kind));
      } else {
        i++;
        const content = b.node.type === "paragraph" ? [b.node] : [paragraph([...(b.node.content ?? [])])];
        items.push({ type: "listItem", content });
      }
    }
    return { type: kind, content: items };
  }
  const out: JSONContent[] = [];
  while (i < blocks.length) {
    const b = blocks[i];
    if (b.list) out.push(list(b.list.level, b.list.kind));
    else { out.push(b.node); i++; }
  }
  return out;
}
