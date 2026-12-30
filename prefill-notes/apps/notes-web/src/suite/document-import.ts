import { unzipSync, type UnzipFileInfo } from "fflate";
import type { JSONContent } from "@tiptap/core";
import { importLimit, validateWorkspaceFile } from "./import-formats.ts";

const MAX_FILE = importLimit;
const MAX_XML = 16 * 1024 * 1024;
const MAX_IMAGE = 2 * 1024 * 1024;
const MAX_MEDIA_TOTAL = 6 * 1024 * 1024;
const MAX_NODES = 150000;
const CONTENT_WIDTH_PX = 672;

export type PageSetup = {
  paper: "letter" | "a4" | "legal";
  orientation: "portrait" | "landscape";
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
};

type Mark = NonNullable<JSONContent["marks"]>[number];
type Align = "left" | "center" | "right" | "justify";
type TextTransform = "uppercase" | "lowercase" | "capitalize" | "small-caps";

const paragraph = (content: JSONContent[] = [], attrs?: Record<string, unknown>): JSONContent => ({
  type: "paragraph",
  ...(attrs && Object.keys(attrs).length ? { attrs } : {}),
  ...(content.length ? { content } : {}),
});
const text = (value: string, marks: JSONContent["marks"] = []): JSONContent[] =>
  value ? [{ type: "text", text: value, ...(marks?.length ? { marks } : {}) }] : [];
const safeLink = (href?: string) => href && /^(https?:\/\/|mailto:)/i.test(href.trim()) ? href.trim() : undefined;

// --- Minimal zero-dependency safe XML DOM (works identically in Browser & Node) ---
type XmlElement = {
  nodeType: 1;
  name: string;
  localName: string;
  attributes: Array<{ name: string; localName: string; value: string }>;
  childNodes: XmlNode[];
  children: XmlElement[];
  textContent: string;
};
type XmlText = { nodeType: 3; textContent: string };
type XmlNode = XmlElement | XmlText;

const localOf = (qname: string) => {
  const idx = qname.indexOf(":");
  return idx >= 0 ? qname.slice(idx + 1) : qname;
};

function decodeEntities(raw: string): string {
  if (raw.indexOf("&") < 0) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, ent: string) => {
    if (ent === "amp") return "&";
    if (ent === "lt") return "<";
    if (ent === "gt") return ">";
    if (ent === "quot") return '"';
    if (ent === "apos") return "'";
    const code = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
    return String.fromCodePoint(code);
  });
}

function parseXml(source: string): XmlElement {
  if (source.length > MAX_XML || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) {
    throw Error("Unsafe or oversized XML.");
  }
  const len = source.length;
  let pos = 0;
  let nodeCount = 0;
  const root: XmlElement = {
    nodeType: 1, name: "#root", localName: "#root", attributes: [], childNodes: [], children: [], textContent: "",
  };
  const stack: XmlElement[] = [root];

  const isWs = (ch: number) => ch === 32 || ch === 9 || ch === 10 || ch === 13;
  const isNameEnd = (ch: number) => isWs(ch) || ch === 62 || ch === 47 || ch === 61; // > / =

  while (pos < len) {
    const lt = source.indexOf("<", pos);
    if (lt < 0) {
      const txt = decodeEntities(source.slice(pos));
      if (txt) stack[stack.length - 1].childNodes.push({ nodeType: 3, textContent: txt });
      break;
    }
    if (lt > pos) {
      const txt = decodeEntities(source.slice(pos, lt));
      if (txt) stack[stack.length - 1].childNodes.push({ nodeType: 3, textContent: txt });
    }
    pos = lt + 1;
    if (source.startsWith("!--", pos)) {
      const end = source.indexOf("-->", pos + 3);
      if (end < 0) throw Error("Invalid document XML.");
      pos = end + 3;
      continue;
    }
    if (source.startsWith("![CDATA[", pos)) {
      const end = source.indexOf("]]>", pos + 8);
      if (end < 0) throw Error("Invalid document XML.");
      const txt = source.slice(pos + 8, end);
      if (txt) stack[stack.length - 1].childNodes.push({ nodeType: 3, textContent: txt });
      pos = end + 3;
      continue;
    }
    if (source[pos] === "?") {
      const end = source.indexOf("?>", pos + 1);
      if (end < 0) throw Error("Invalid document XML.");
      pos = end + 2;
      continue;
    }
    if (source[pos] === "/") {
      pos++;
      const nameStart = pos;
      while (pos < len && !isWs(source.charCodeAt(pos)) && source[pos] !== ">") pos++;
      const endName = source.slice(nameStart, pos);
      while (pos < len && isWs(source.charCodeAt(pos))) pos++;
      if (source[pos] !== ">") throw Error("Invalid document XML.");
      pos++;
      if (stack.length <= 1 || stack[stack.length - 1].name !== endName) throw Error("Invalid document XML.");
      stack.pop();
      continue;
    }
    if (source[pos] === "!") throw Error("Unsafe or oversized XML.");

    const nameStart = pos;
    while (pos < len && !isNameEnd(source.charCodeAt(pos))) pos++;
    const name = source.slice(nameStart, pos);
    if (!name) throw Error("Invalid document XML.");

    const attributes: Array<{ name: string; localName: string; value: string }> = [];
    let selfClose = false;
    while (pos < len) {
      while (pos < len && isWs(source.charCodeAt(pos))) pos++;
      if (source[pos] === "/") {
        pos++;
        if (source[pos] !== ">") throw Error("Invalid document XML.");
        pos++;
        selfClose = true;
        break;
      }
      if (source[pos] === ">") {
        pos++;
        break;
      }
      const aStart = pos;
      while (pos < len && !isNameEnd(source.charCodeAt(pos))) pos++;
      const aName = source.slice(aStart, pos);
      if (!aName) throw Error("Invalid document XML.");
      while (pos < len && isWs(source.charCodeAt(pos))) pos++;
      if (source[pos] !== "=") throw Error("Invalid document XML.");
      pos++;
      while (pos < len && isWs(source.charCodeAt(pos))) pos++;
      const quote = source[pos];
      if (quote !== '"' && quote !== "'") throw Error("Invalid document XML.");
      pos++;
      const vEnd = source.indexOf(quote, pos);
      if (vEnd < 0) throw Error("Invalid document XML.");
      attributes.push({ name: aName, localName: localOf(aName), value: decodeEntities(source.slice(pos, vEnd)) });
      pos = vEnd + 1;
    }

    if (++nodeCount > MAX_NODES * 3) throw Error("Document is too complex.");
    const el: XmlElement = {
      nodeType: 1, name, localName: localOf(name), attributes, childNodes: [], children: [], textContent: "",
    };
    const parent = stack[stack.length - 1];
    parent.childNodes.push(el);
    parent.children.push(el);
    if (!selfClose) {
      if (stack.length > 256) throw Error("Document is too complex.");
      stack.push(el);
    }
  }
  if (stack.length !== 1 || !root.children.length) throw Error("Invalid document XML.");
  const fillText = (el: XmlElement): string => {
    let out = "";
    for (const c of el.childNodes) {
      out += c.nodeType === 3 ? c.textContent : fillText(c);
    }
    el.textContent = out;
    return out;
  };
  fillText(root.children[0]);
  return root.children[0];
}

const children = (el: XmlElement) => el.children;
const named = (el: XmlElement | undefined, name: string) => el ? el.children.find((c) => c.localName === name) : undefined;
const allNamed = (el: XmlElement | undefined, name: string) => el ? el.children.filter((c) => c.localName === name) : [];
const attr = (el: XmlElement | undefined, name: string) =>
  el ? el.attributes.find((a) => a.localName === name)?.value : undefined;
const qattr = (el: XmlElement | undefined, name: string) =>
  el ? el.attributes.find((a) => a.name === name)?.value ?? el.attributes.find((a) => a.localName === localOf(name))?.value : undefined;
function descendants(el: XmlElement, name: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (n: XmlElement) => {
    for (const c of n.children) {
      if (c.localName === name) out.push(c);
      walk(c);
    }
  };
  walk(el);
  return out;
}

// --- Archive reading ---
const SUPPORTED_MEDIA_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

function readArchive(bytes: Uint8Array, format: "docx" | "odt", includeMedia: boolean) {
  if (bytes.byteLength > MAX_FILE) throw Error("Document exceeds the 10 MB limit.");
  const wanted = format === "docx"
    ? new Set([
      "word/document.xml",
      "word/styles.xml",
      "word/numbering.xml",
      "word/theme/theme1.xml",
      "word/_rels/document.xml.rels",
    ])
    : new Set(["content.xml", "styles.xml"]);
  let count = 0;
  let totalXml = 0;
  let totalMedia = 0;
  let hasMedia = false;
  const skippedMedia: string[] = [];
  const seen = new Set<string>();
  const parts = unzipSync(bytes, { filter: (f: UnzipFileInfo) => {
    if (++count > 5000) throw Error("Too many entries in the document.");
    const isMedia = /^(?:word\/media\/|Pictures\/)/i.test(f.name);
    if (isMedia) {
      hasMedia = true;
      if (!includeMedia || format !== "docx" || !/^word\/media\//i.test(f.name)) return false;
      const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
      if (!SUPPORTED_MEDIA_EXT[ext]) {
        skippedMedia.push("unsupported");
        return false;
      }
      if (f.originalSize > MAX_IMAGE || totalMedia + f.originalSize > MAX_MEDIA_TOTAL) {
        skippedMedia.push("oversized");
        return false;
      }
      if (seen.has(f.name)) return false;
      seen.add(f.name);
      totalMedia += f.originalSize;
      return true;
    }
    if (!wanted.has(f.name)) return false;
    if (seen.has(f.name)) throw Error("Duplicate document entry.");
    seen.add(f.name);
    totalXml += f.originalSize;
    if (f.originalSize > MAX_XML || totalXml > MAX_XML * 2) throw Error("Document expands beyond the size limit.");
    return true;
  } });

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const xmlParts = new Map<string, string>();
  const mediaParts = new Map<string, Uint8Array>();
  for (const [name, value] of Object.entries(parts)) {
    if (/^word\/media\//i.test(name)) {
      if (value.byteLength > MAX_IMAGE) { skippedMedia.push("oversized"); continue; }
      mediaParts.set(name.toLowerCase(), value);
    } else {
      if (value.length > MAX_XML) throw Error("Document expands beyond the size limit.");
      xmlParts.set(name, decoder.decode(value));
    }
  }
  const required = format === "docx" ? "word/document.xml" : "content.xml";
  if (!xmlParts.has(required)) throw Error("This file is not a valid " + format.toUpperCase() + " document.");
  return { xmlParts, mediaParts, hasMedia, skippedMedia };
}

/** Only inflate required entries, with a bound on declared uncompressed sizes. */
export function documentParts(bytes: Uint8Array, format: "docx" | "odt", warn?: (message: string) => void) {
  const { xmlParts, hasMedia } = readArchive(bytes, format, false);
  if (hasMedia) warn?.("Embedded images and media were omitted.");
  return xmlParts;
}

// --- Shared formatting helpers ---
function cleanFontFamily(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/["']/g, "").trim();
  if (!cleaned || cleaned.length > 80) return undefined;
  return /^[A-Za-z0-9 ,._-]+$/.test(cleaned) ? cleaned : undefined;
}

function normalizePt(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1).replace(/\.0$/, "")}pt`;
}

function cleanFontSize(raw?: string): string | undefined {
  if (!raw) return undefined;
  const m = /^(\d+(?:\.\d+)?)(pt|px)$/i.exec(raw.trim());
  if (!m) return undefined;
  const value = Number(m[1]);
  const pt = m[2].toLowerCase() === "px" ? Math.round(value * 0.75 * 2) / 2 : value;
  if (!Number.isFinite(pt) || pt < 6 || pt > 96) return undefined;
  return normalizePt(pt);
}

function parseCssColor(raw?: string): string | undefined {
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

function formatMark(attrs: {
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

function addMark(marks: Mark[], type: string, attrs?: Record<string, unknown>): Mark[] {
  return [...marks.filter((m) => m.type !== type), { type, ...(attrs ? { attrs } : {}) }];
}

function mergeDocTextFormat(marks: Mark[], patch: {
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function detectImageMime(path: string, bytes: Uint8Array): string | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return SUPPORTED_MEDIA_EXT[ext];
}

function resolveZipPath(baseDir: string, target: string): string {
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
type ListBlock = { node: JSONContent; list?: { kind: "bulletList" | "orderedList"; level: number } };
function withLists(blocks: ListBlock[]): JSONContent[] {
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

// --- OOXML Theme ---
type ThemeInfo = {
  colors: Map<string, string>; // dk1, lt1, dk2, lt2, accent1..6, hlink, folHlink -> #rrggbb
  majorFont?: string;
  minorFont?: string;
};

const THEME_COLOR_ALIAS: Record<string, string> = {
  dark1: "dk1",
  text1: "dk1",
  light1: "lt1",
  background1: "lt1",
  dark2: "dk2",
  text2: "dk2",
  light2: "lt2",
  background2: "lt2",
  hyperlink: "hlink",
  followedHyperlink: "folHlink",
};

function parseTheme(source?: string): ThemeInfo {
  const colors = new Map<string, string>();
  let majorFont: string | undefined;
  let minorFont: string | undefined;
  if (!source) return { colors };
  const doc = parseXml(source);
  const clrScheme = descendants(doc, "clrScheme")[0];
  if (clrScheme) {
    for (const entry of children(clrScheme)) {
      const srgb = named(entry, "srgbClr");
      const sys = named(entry, "sysClr");
      const hex = attr(srgb, "val") ?? attr(sys, "lastClr");
      if (hex && /^[\da-f]{6}$/i.test(hex)) colors.set(entry.localName, `#${hex.toLowerCase()}`);
    }
  }
  const major = descendants(doc, "majorFont")[0];
  const minor = descendants(doc, "minorFont")[0];
  majorFont = cleanFontFamily(attr(named(major, "latin"), "typeface"));
  minorFont = cleanFontFamily(attr(named(minor, "latin"), "typeface"));
  return { colors, majorFont, minorFont };
}

function applyTintShade(hex: string, tintHex?: string, shadeHex?: string): string {
  let r = parseInt(hex.slice(1, 3), 16);
  let g = parseInt(hex.slice(3, 5), 16);
  let b = parseInt(hex.slice(5, 7), 16);
  if (tintHex && /^[\da-f]{1,2}$/i.test(tintHex)) {
    const f = parseInt(tintHex, 16) / 255;
    r = Math.round(r + (255 - r) * (1 - f));
    g = Math.round(g + (255 - g) * (1 - f));
    b = Math.round(b + (255 - b) * (1 - f));
  }
  if (shadeHex && /^[\da-f]{1,2}$/i.test(shadeHex)) {
    const f = parseInt(shadeHex, 16) / 255;
    r = Math.round(r * f);
    g = Math.round(g * f);
    b = Math.round(b * f);
  }
  const toHex = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

const HIGHLIGHT_MAP: Record<string, string> = {
  yellow: "#ffff00",
  green: "#00ff00",
  cyan: "#00ffff",
  magenta: "#ff00ff",
  blue: "#0000ff",
  red: "#ff0000",
  darkblue: "#000080",
  darkcyan: "#008080",
  darkgreen: "#008000",
  darkmagenta: "#800080",
  darkred: "#800000",
  darkyellow: "#808000",
  darkgray: "#808080",
  lightgray: "#c0c0c0",
  black: "#000000",
  white: "#ffffff",
};

function resolveThemeColor(
  theme: ThemeInfo,
  directVal?: string,
  themeColor?: string,
  themeTint?: string,
  themeShade?: string,
): string | undefined {
  if (directVal) {
    const lower = directVal.trim().toLowerCase();
    if (lower === "auto" || lower === "none" || lower === "nil" || lower === "clear") {
      // Fall through to themeColor only if present (normally absent with auto).
      if (!themeColor) return undefined;
    } else if (/^[\da-f]{6}$/.test(lower)) {
      return `#${lower}`;
    } else if (/^#[\da-f]{6}$/.test(lower)) {
      return lower;
    }
  }
  if (themeColor) {
    const key = THEME_COLOR_ALIAS[themeColor] ?? themeColor;
    const base = theme.colors.get(key);
    if (base) return applyTintShade(base, themeTint, themeShade);
  }
  return undefined;
}

function resolveThemeFont(theme: ThemeInfo, themeFont?: string): string | undefined {
  if (!themeFont) return undefined;
  if (/^major/i.test(themeFont)) return theme.majorFont;
  if (/^minor/i.test(themeFont)) return theme.minorFont;
  return undefined;
}

// --- OOXML Property Extraction & Style Inheritance ---
type RunProps = {
  rStyle?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  caps?: boolean;
  smallCaps?: boolean;
  vertAlign?: "superscript" | "subscript" | "baseline";
  fontFamily?: string;
  fontSize?: string;
  color?: string;
  backgroundColor?: string | null; // null explicitly clears
};

type TabDef = { pos: number; val: string; clear?: boolean };

type BorderSides = {
  top?: string | null;
  right?: string | null;
  bottom?: string | null;
  left?: string | null;
  insideH?: string | null;
  insideV?: string | null;
};

type ParaProps = {
  pStyle?: string;
  textAlign?: Align;
  lineHeight?: string;
  spaceBefore?: string;
  spaceAfter?: string;
  indentLeft?: string;
  indentRight?: string;
  firstLineIndent?: string;
  borderTop?: string | null;
  borderBottom?: string | null;
  backgroundColor?: string | null;
  pageBreakBefore?: boolean;
  numId?: string;
  ilvl?: number;
  tabs?: TabDef[];
  outlineLvl?: number;
};

type TableProps = {
  tblStyle?: string;
  borders?: BorderSides;
};

type StyleDef = {
  id: string;
  type?: string;
  name?: string;
  basedOn?: string;
  isDefault?: boolean;
  rPr: RunProps;
  pPr: ParaProps;
  tblPr: TableProps;
};

const isOff = (el: XmlElement) => {
  const val = attr(el, "val");
  return val !== undefined && ["0", "false", "none", "off"].includes(val.toLowerCase());
};

function borderToCss(el: XmlElement, theme: ThemeInfo): string | null {
  const val = (attr(el, "val") ?? "").toLowerCase();
  if (!val || val === "none" || val === "nil") return null;
  const szEighths = Number(attr(el, "sz") ?? 4);
  const px = Number.isFinite(szEighths) && szEighths > 0 ? Math.max(1, Math.round(szEighths / 6)) : 1;
  const style = val.includes("double")
    ? "double"
    : val.includes("dotted") || val === "dotdash"
      ? "dotted"
      : val.includes("dash")
        ? "dashed"
        : "solid";
  const color = resolveThemeColor(
    theme,
    attr(el, "color"),
    attr(el, "themeColor"),
    attr(el, "themeTint"),
    attr(el, "themeShade"),
  ) ?? "#000000";
  return `${px}px ${style} ${color}`;
}

function parseBorders(el: XmlElement | undefined, theme: ThemeInfo): BorderSides | undefined {
  if (!el) return undefined;
  const sides: BorderSides = {};
  let any = false;
  for (const child of children(el)) {
    const raw = child.localName;
    const key = raw === "start" ? "left" : raw === "end" ? "right" : raw;
    if (key === "top" || key === "right" || key === "bottom" || key === "left" || key === "insideH" || key === "insideV") {
      sides[key] = borderToCss(child, theme);
      any = true;
    }
  }
  return any ? sides : undefined;
}

function parseRunProps(rp: XmlElement | undefined, theme: ThemeInfo): RunProps {
  const out: RunProps = {};
  if (!rp) return out;
  const rStyle = named(rp, "rStyle");
  if (rStyle) out.rStyle = attr(rStyle, "val");

  for (const [tag, key] of [
    ["b", "bold"],
    ["i", "italic"],
    ["u", "underline"],
    ["strike", "strike"],
    ["dstrike", "strike"],
    ["caps", "caps"],
    ["smallCaps", "smallCaps"],
  ] as const) {
    const el = named(rp, tag);
    if (el) out[key] = !isOff(el);
  }

  const va = named(rp, "vertAlign");
  const vaVal = va && attr(va, "val")?.toLowerCase();
  if (vaVal === "superscript" || vaVal === "subscript" || vaVal === "baseline") out.vertAlign = vaVal;

  const fonts = named(rp, "rFonts");
  if (fonts) {
    const family =
      cleanFontFamily(attr(fonts, "ascii")) ??
      cleanFontFamily(attr(fonts, "hAnsi")) ??
      cleanFontFamily(attr(fonts, "cs")) ??
      resolveThemeFont(theme, attr(fonts, "asciiTheme")) ??
      resolveThemeFont(theme, attr(fonts, "hAnsiTheme"));
    if (family) out.fontFamily = family;
  }

  const sz = attr(named(rp, "sz"), "val");
  if (sz && /^\d+(?:\.\d+)?$/.test(sz)) {
    const size = cleanFontSize(`${Number(sz) / 2}pt`);
    if (size) out.fontSize = size;
  }

  const colEl = named(rp, "color");
  if (colEl) {
    const color = resolveThemeColor(
      theme,
      attr(colEl, "val"),
      attr(colEl, "themeColor"),
      attr(colEl, "themeTint"),
      attr(colEl, "themeShade"),
    );
    if (color) out.color = color;
  }

  const hl = named(rp, "highlight");
  if (hl) {
    const hlVal = (attr(hl, "val") ?? "").toLowerCase();
    if (hlVal === "none") out.backgroundColor = null;
    else if (HIGHLIGHT_MAP[hlVal]) out.backgroundColor = HIGHLIGHT_MAP[hlVal];
  }

  const shd = named(rp, "shd");
  if (shd && out.backgroundColor === undefined) {
    const bg = resolveThemeColor(
      theme,
      attr(shd, "fill"),
      attr(shd, "themeFill"),
      attr(shd, "themeFillTint"),
      attr(shd, "themeFillShade"),
    );
    if (bg) out.backgroundColor = bg;
  }
  return out;
}

function mergeRunProps(base: RunProps, over: RunProps): RunProps {
  const out: RunProps = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

function parseParaProps(pp: XmlElement | undefined, theme: ThemeInfo): ParaProps {
  const out: ParaProps = {};
  if (!pp) return out;
  const pStyle = named(pp, "pStyle");
  if (pStyle) out.pStyle = attr(pStyle, "val");

  const jc = attr(named(pp, "jc"), "val")?.toLowerCase();
  if (jc) {
    const mapped = jc === "both" || jc === "distribute" ? "justify" : jc === "start" ? "left" : jc === "end" ? "right" : jc;
    if (mapped === "left" || mapped === "center" || mapped === "right" || mapped === "justify") out.textAlign = mapped;
  }

  const spacing = named(pp, "spacing");
  if (spacing) {
    const before = attr(spacing, "before");
    if (before && /^-?\d+(?:\.\d+)?$/.test(before)) {
      const pt = Number(before) / 20;
      if (pt >= 0 && pt <= 240) out.spaceBefore = normalizePt(pt);
    }
    const after = attr(spacing, "after");
    if (after && /^-?\d+(?:\.\d+)?$/.test(after)) {
      const pt = Number(after) / 20;
      if (pt >= 0 && pt <= 240) out.spaceAfter = normalizePt(pt);
    }
    const line = attr(spacing, "line");
    const rule = (attr(spacing, "lineRule") ?? "auto").toLowerCase();
    if (line && /^\d+(?:\.\d+)?$/.test(line)) {
      const n = Number(line);
      if (rule === "exact" || rule === "atleast") {
        const pt = n / 20;
        if (pt >= 6 && pt <= 144) out.lineHeight = normalizePt(pt);
      } else {
        const ratio = Math.round((n / 240) * 100) / 100;
        if (ratio >= 0.5 && ratio <= 5) out.lineHeight = String(ratio);
      }
    }
  }

  const ind = named(pp, "ind");
  if (ind) {
    const left = attr(ind, "left") ?? attr(ind, "start");
    if (left && /^-?\d+(?:\.\d+)?$/.test(left)) out.indentLeft = normalizePt(Number(left) / 20);
    const right = attr(ind, "right") ?? attr(ind, "end");
    if (right && /^-?\d+(?:\.\d+)?$/.test(right)) out.indentRight = normalizePt(Number(right) / 20);
    const first = attr(ind, "firstLine");
    const hanging = attr(ind, "hanging");
    if (first && /^-?\d+(?:\.\d+)?$/.test(first)) out.firstLineIndent = normalizePt(Number(first) / 20);
    else if (hanging && /^\d+(?:\.\d+)?$/.test(hanging)) out.firstLineIndent = normalizePt(-Number(hanging) / 20);
  }

  const pBdr = parseBorders(named(pp, "pBdr"), theme);
  if (pBdr) {
    if ("top" in pBdr) out.borderTop = pBdr.top;
    if ("bottom" in pBdr) out.borderBottom = pBdr.bottom;
  }

  const shd = named(pp, "shd");
  if (shd) {
    const fillVal = (attr(shd, "fill") ?? "").toLowerCase();
    if (fillVal === "auto" || fillVal === "none" || fillVal === "clear") {
      if (attr(shd, "themeFill")) {
        const bg = resolveThemeColor(theme, undefined, attr(shd, "themeFill"), attr(shd, "themeFillTint"), attr(shd, "themeFillShade"));
        if (bg) out.backgroundColor = bg;
      } else {
        out.backgroundColor = null;
      }
    } else {
      const bg = resolveThemeColor(theme, attr(shd, "fill"), attr(shd, "themeFill"), attr(shd, "themeFillTint"), attr(shd, "themeFillShade"));
      if (bg) out.backgroundColor = bg;
    }
  }

  const pbb = named(pp, "pageBreakBefore");
  if (pbb) out.pageBreakBefore = !isOff(pbb);

  const numPr = named(pp, "numPr");
  if (numPr) {
    const numId = attr(named(numPr, "numId"), "val");
    if (numId !== undefined) out.numId = numId;
    const ilvl = attr(named(numPr, "ilvl"), "val");
    if (ilvl !== undefined && /^\d+$/.test(ilvl)) out.ilvl = Number(ilvl);
  }

  const tabsEl = named(pp, "tabs");
  if (tabsEl) {
    const tabs: TabDef[] = [];
    for (const t of allNamed(tabsEl, "tab")) {
      const val = (attr(t, "val") ?? "").toLowerCase();
      const pos = Number(attr(t, "pos") ?? NaN);
      if (!val || !Number.isFinite(pos)) continue;
      if (val === "clear") tabs.push({ pos, val, clear: true });
      else tabs.push({ pos, val });
    }
    if (tabs.length) out.tabs = tabs;
  }

  const outline = attr(named(pp, "outlineLvl"), "val");
  if (outline !== undefined && /^[0-5]$/.test(outline)) out.outlineLvl = Number(outline);
  return out;
}

function mergeTabs(base: TabDef[] | undefined, over: TabDef[] | undefined): TabDef[] | undefined {
  if (!over?.length) return base ? [...base] : undefined;
  const result = base ? [...base] : [];
  for (const t of over) {
    const idx = result.findIndex((existing) => existing.pos === t.pos);
    if (idx >= 0) result.splice(idx, 1);
    if (!t.clear) result.push(t);
  }
  result.sort((a, b) => a.pos - b.pos);
  return result.length ? result : undefined;
}

function mergeParaProps(base: ParaProps, over: ParaProps): ParaProps {
  const out: ParaProps = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (k === "tabs" || v === undefined) continue;
    (out as Record<string, unknown>)[k] = v;
  }
  const tabs = mergeTabs(base.tabs, over.tabs);
  if (tabs) out.tabs = tabs;
  else if (over.tabs?.length) delete out.tabs;
  return out;
}

function parseTableProps(tblPr: XmlElement | undefined, theme: ThemeInfo): TableProps {
  const out: TableProps = {};
  if (!tblPr) return out;
  const tblStyle = attr(named(tblPr, "tblStyle"), "val");
  if (tblStyle) out.tblStyle = tblStyle;
  const borders = parseBorders(named(tblPr, "tblBorders"), theme);
  if (borders) out.borders = borders;
  return out;
}

function mergeTableProps(base: TableProps, over: TableProps): TableProps {
  const borders = base.borders || over.borders ? { ...base.borders, ...over.borders } : undefined;
  return {
    tblStyle: over.tblStyle ?? base.tblStyle,
    ...(borders ? { borders } : {}),
  };
}

function parseStyles(source: string | undefined, theme: ThemeInfo) {
  let defaultRPr: RunProps = {};
  let defaultPPr: ParaProps = {};
  let defaultParaStyleId: string | undefined;
  const styles = new Map<string, StyleDef>();
  if (source) {
    const doc = parseXml(source);
    const dd = named(doc, "docDefaults");
    if (dd) {
      defaultRPr = parseRunProps(named(named(dd, "rPrDefault"), "rPr"), theme);
      defaultPPr = parseParaProps(named(named(dd, "pPrDefault"), "pPr"), theme);
    }
    for (const s of allNamed(doc, "style")) {
      const id = attr(s, "styleId");
      if (!id) continue;
      const type = attr(s, "type");
      const isDefault = attr(s, "default") === "1" || attr(s, "default") === "true";
      if (isDefault && type === "paragraph") defaultParaStyleId = id;
      styles.set(id, {
        id,
        type,
        name: attr(named(s, "name"), "val"),
        basedOn: attr(named(s, "basedOn"), "val"),
        isDefault,
        rPr: parseRunProps(named(s, "rPr"), theme),
        pPr: parseParaProps(named(s, "pPr"), theme),
        tblPr: parseTableProps(named(s, "tblPr"), theme),
      });
    }
  }

  const cache = new Map<string, { rPr: RunProps; pPr: ParaProps; tblPr: TableProps; name?: string }>();
  function resolve(id?: string, seen = new Set<string>()): { rPr: RunProps; pPr: ParaProps; tblPr: TableProps; name?: string } {
    if (!id) return { rPr: defaultRPr, pPr: defaultPPr, tblPr: {} };
    if (cache.has(id)) return cache.get(id)!;
    if (seen.has(id) || seen.size > 32) return { rPr: defaultRPr, pPr: defaultPPr, tblPr: {} };
    const def = styles.get(id);
    if (!def) return { rPr: defaultRPr, pPr: defaultPPr, tblPr: {} };
    seen.add(id);
    const parent = def.basedOn
      ? resolve(def.basedOn, seen)
      : { rPr: defaultRPr, pPr: defaultPPr, tblPr: {} };
    const resolved = {
      rPr: mergeRunProps(parent.rPr, def.rPr),
      pPr: mergeParaProps(parent.pPr, def.pPr),
      tblPr: mergeTableProps(parent.tblPr, def.tblPr),
      name: def.name,
    };
    cache.set(id, resolved);
    return resolved;
  }

  return { defaultRPr, defaultPPr, defaultParaStyleId, styles, resolve };
}

function runPropsToMarks(rp: RunProps, base: Mark[] = []): Mark[] {
  let marks = base;
  if (rp.bold) marks = addMark(marks, "bold");
  else if (rp.bold === false) marks = marks.filter((m) => m.type !== "bold");

  if (rp.italic) marks = addMark(marks, "italic");
  else if (rp.italic === false) marks = marks.filter((m) => m.type !== "italic");

  if (rp.underline) marks = addMark(marks, "underline");
  else if (rp.underline === false) marks = marks.filter((m) => m.type !== "underline");

  if (rp.strike) marks = addMark(marks, "strike");
  else if (rp.strike === false) marks = marks.filter((m) => m.type !== "strike");

  if (rp.vertAlign === "superscript") {
    marks = addMark(marks.filter((m) => m.type !== "subscript"), "superscript");
  } else if (rp.vertAlign === "subscript") {
    marks = addMark(marks.filter((m) => m.type !== "superscript"), "subscript");
  } else if (rp.vertAlign === "baseline") {
    marks = marks.filter((m) => m.type !== "superscript" && m.type !== "subscript");
  }

  const textTransform: TextTransform | undefined = rp.caps
    ? "uppercase"
    : rp.smallCaps
      ? "small-caps"
      : undefined;

  const fmtPatch: {
    fontFamily?: string;
    fontSize?: string;
    color?: string;
    backgroundColor?: string;
    textTransform?: TextTransform;
  } = {};
  if (rp.fontFamily) fmtPatch.fontFamily = rp.fontFamily;
  if (rp.fontSize) fmtPatch.fontSize = rp.fontSize;
  if (rp.color) fmtPatch.color = rp.color;
  if (typeof rp.backgroundColor === "string") fmtPatch.backgroundColor = rp.backgroundColor;
  if (textTransform) fmtPatch.textTransform = textTransform;

  if (Object.keys(fmtPatch).length) marks = mergeDocTextFormat(marks, fmtPatch);
  if (rp.backgroundColor === null) {
    const existing = marks.find((m) => m.type === "docTextFormat")?.attrs as Record<string, string> | undefined;
    if (existing?.backgroundColor) {
      const rest = { ...existing };
      delete rest.backgroundColor;
      marks = marks.filter((m) => m.type !== "docTextFormat");
      if (Object.keys(rest).length) marks.push({ type: "docTextFormat", attrs: rest });
    }
  }
  return marks;
}

// --- OOXML Numbering ---
function parseNumbering(source?: string): Map<string, Map<number, "bulletList" | "orderedList" | "none">> {
  const result = new Map<string, Map<number, "bulletList" | "orderedList" | "none">>();
  if (!source) return result;
  const doc = parseXml(source);
  const toKind = (fmt?: string): "bulletList" | "orderedList" | "none" => {
    const lower = (fmt ?? "").toLowerCase();
    if (lower === "none") return "none";
    if (lower === "bullet") return "bulletList";
    return "orderedList";
  };
  const abstract = new Map<string, Map<number, "bulletList" | "orderedList" | "none">>();
  for (const a of allNamed(doc, "abstractNum")) {
    const aid = attr(a, "abstractNumId");
    if (!aid) continue;
    const levels = new Map<number, "bulletList" | "orderedList" | "none">();
    for (const lvl of allNamed(a, "lvl")) {
      const ilvl = Number(attr(lvl, "ilvl") ?? 0);
      const fmt = attr(named(lvl, "numFmt"), "val");
      levels.set(ilvl, toKind(fmt));
    }
    abstract.set(aid, levels);
  }
  for (const n of allNamed(doc, "num")) {
    const id = attr(n, "numId");
    const ref = attr(named(n, "abstractNumId"), "val");
    if (!id) continue;
    const levels = new Map(ref ? abstract.get(ref) : undefined);
    for (const ov of allNamed(n, "lvlOverride")) {
      const ilvl = Number(attr(ov, "ilvl") ?? 0);
      const lvl = named(ov, "lvl");
      const fmt = lvl && attr(named(lvl, "numFmt"), "val");
      if (fmt !== undefined) levels.set(ilvl, toKind(fmt));
    }
    result.set(id, levels);
  }
  return result;
}

// --- OOXML Page Setup ---
function parsePageSetup(body: XmlElement): PageSetup | undefined {
  const sectPr = named(body, "sectPr") ?? descendants(body, "sectPr").at(-1);
  if (!sectPr) return undefined;
  const pgSz = named(sectPr, "pgSz");
  const pgMar = named(sectPr, "pgMar");
  if (!pgSz && !pgMar) return undefined;

  const w = Number(attr(pgSz, "w") ?? 12240);
  const h = Number(attr(pgSz, "h") ?? 15840);
  const orientAttr = attr(pgSz, "orient")?.toLowerCase();
  const orientation: "portrait" | "landscape" =
    orientAttr === "landscape" || (Number.isFinite(w) && Number.isFinite(h) && w > h) ? "landscape" : "portrait";

  const min = Math.min(w, h);
  const max = Math.max(w, h);
  let paper: "letter" | "a4" | "legal" = "letter";
  if (Math.abs(min - 11906) <= 350 && Math.abs(max - 16838) <= 350) paper = "a4";
  else if (max >= 18500) paper = "legal";

  const inches = (raw?: string) => {
    const n = Number(raw);
    if (!raw || !Number.isFinite(n) || n < 0) return 1;
    return Math.min(4, Math.round((n / 1440) * 100) / 100);
  };
  return {
    paper,
    orientation,
    marginTop: inches(attr(pgMar, "top")),
    marginRight: inches(attr(pgMar, "right")),
    marginBottom: inches(attr(pgMar, "bottom")),
    marginLeft: inches(attr(pgMar, "left")),
  };
}

// --- OOXML VML width parsing ---
function parseVmlWidthPx(style?: string): number | undefined {
  if (!style) return undefined;
  const m = /(?:^|;)\s*width\s*:\s*([\d.]+)\s*(pt|in|cm|mm|px)/i.exec(style);
  if (!m) return undefined;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  const unit = m[2].toLowerCase();
  const px = unit === "pt"
    ? val * (96 / 72)
    : unit === "in"
      ? val * 96
      : unit === "cm"
        ? val * (96 / 2.54)
        : unit === "mm"
          ? val * (96 / 25.4)
          : val;
  return Math.max(24, Math.min(720, Math.round(px)));
}

// --- Main DOCX Parser ---
function docx(xmlParts: Map<string, string>, mediaParts: Map<string, Uint8Array>): { doc: JSONContent; pageSetup?: PageSetup } {
  const root = parseXml(xmlParts.get("word/document.xml")!);
  const body = descendants(root, "body")[0];
  if (!body) throw Error("Document body is missing.");

  const theme = parseTheme(xmlParts.get("word/theme/theme1.xml"));
  const styleSheet = parseStyles(xmlParts.get("word/styles.xml"), theme);
  const numbering = parseNumbering(xmlParts.get("word/numbering.xml"));
  const pageSetup = parsePageSetup(body);

  const rels = new Map<string, { type: string; target: string; mode?: string }>();
  if (xmlParts.has("word/_rels/document.xml.rels")) {
    for (const rel of descendants(parseXml(xmlParts.get("word/_rels/document.xml.rels")!), "Relationship")) {
      const id = attr(rel, "Id");
      const target = attr(rel, "Target");
      const type = attr(rel, "Type") ?? "";
      const mode = attr(rel, "TargetMode");
      if (id && target) rels.set(id, { type, target, mode });
    }
  }

  const links = new Map<string, string>();
  const images = new Map<string, string>(); // rId -> data URL
  for (const [id, rel] of rels) {
    if (rel.type.includes("/hyperlink")) {
      const href = safeLink(rel.target);
      if (href) links.set(id, href);
    } else if (rel.type.includes("/image") && rel.mode?.toLowerCase() !== "external") {
      const zipPath = resolveZipPath("word", rel.target);
      const data = mediaParts.get(zipPath);
      if (data) {
        const mime = detectImageMime(zipPath, data);
        if (mime) images.set(id, `data:${mime};base64,${bytesToBase64(data)}`);
      }
    }
  }

  function extractImagesFromDrawing(el: XmlElement, paraAlign?: Align): JSONContent[] {
    const out: JSONContent[] = [];
    // Respect AlternateContent: only inspect Choice if present.
    const rootNodes = el.localName === "AlternateContent"
      ? [named(el, "Choice") ?? named(el, "Fallback")].filter((n): n is XmlElement => !!n)
      : [el];
    for (const scope of rootNodes) {
      for (const blip of descendants(scope, "blip")) {
        const rid = qattr(blip, "r:embed") ?? qattr(blip, "r:link");
        const src = rid && images.get(rid);
        if (!src) continue;
        // Look up nearest wp:inline / wp:anchor parent indirectly via scope descendants
        const ext = descendants(scope, "extent")[0];
        const cx = Number(attr(ext, "cx") ?? NaN);
        const width = Number.isFinite(cx) && cx > 0 ? Math.max(24, Math.min(720, Math.round(cx / 9525))) : undefined;
        const docPr = descendants(scope, "docPr")[0];
        const cNvPr = descendants(scope, "cNvPr")[0];
        const alt = (attr(docPr, "descr") || attr(cNvPr, "descr") || attr(docPr, "name") || attr(cNvPr, "name") || "").trim() || undefined;
        const attrs: Record<string, unknown> = { src };
        if (alt) attrs.alt = alt;
        if (width) attrs.width = width;
        if (paraAlign === "left" || paraAlign === "center" || paraAlign === "right") attrs.align = paraAlign;
        out.push({ type: "docImage", attrs });
        break; // Avoid duplicate blips from nested fallback inside same drawing.
      }
    }
    return out;
  }

  function extractImagesFromPict(el: XmlElement, paraAlign?: Align): JSONContent[] {
    const out: JSONContent[] = [];
    const shapes = descendants(el, "shape");
    const targetShapes = shapes.length ? shapes : [el];
    for (const shape of targetShapes) {
      const imgData = descendants(shape, "imagedata")[0];
      if (!imgData) continue;
      const rid = qattr(imgData, "r:id") ?? qattr(imgData, "r:href");
      const src = rid && images.get(rid);
      if (!src) continue;
      const width = parseVmlWidthPx(attr(shape, "style"));
      const alt = (qattr(imgData, "o:title") || attr(shape, "alt") || "").trim() || undefined;
      const attrs: Record<string, unknown> = { src };
      if (alt) attrs.alt = alt;
      if (width) attrs.width = width;
      if (paraAlign === "left" || paraAlign === "center" || paraAlign === "right") attrs.align = paraAlign;
      out.push({ type: "docImage", attrs });
    }
    return out;
  }

  let visited = 0;

  function headingLevelFor(pStyleId: string | undefined, pPr: ParaProps, styleName?: string): number | undefined {
    const check = (value?: string) => {
      if (!value) return undefined;
      const m = /(?:heading|titre)\s*([1-6])(?:\s|$)/i.exec(value);
      return m ? Number(m[1]) : undefined;
    };
    const byName = check(styleName) ?? check(pStyleId);
    if (byName) return byName;
    if (pPr.outlineLvl !== undefined && pPr.outlineLvl >= 0 && pPr.outlineLvl <= 5) return pPr.outlineLvl + 1;
    return undefined;
  }

  function unwrapChildren(el: XmlElement): XmlElement[] {
    const tag = el.localName;
    if (tag === "sdt") {
      const content = named(el, "sdtContent");
      return content ? children(content) : [];
    }
    if (tag === "AlternateContent") {
      const choice = named(el, "Choice") ?? named(el, "Fallback");
      return choice ? children(choice) : [];
    }
    return children(el);
  }

  function parseParagraph(el: XmlElement): ListBlock[] {
    if (++visited > MAX_NODES) throw Error("Document is too complex.");
    const pPrEl = named(el, "pPr");
    const directPPr = parseParaProps(pPrEl, theme);
    const styleId = directPPr.pStyle ?? styleSheet.defaultParaStyleId;
    const resolvedStyle = styleSheet.resolve(styleId);
    const effPPr = mergeParaProps(resolvedStyle.pPr, directPPr);
    const hasRightTab = !!effPPr.tabs?.some((t) => t.val === "right" || t.val === "end");
    let usedRightTab = false;

    const baseRunProps = styleId ? resolvedStyle.rPr : styleSheet.defaultRPr;

    function inline(node: XmlElement, curRunProps: RunProps, linkHref: string | undefined, depth: number): JSONContent[] {
      if (++visited > MAX_NODES || depth > 64) throw Error("Document is too complex.");
      const tag = node.localName;
      if ([
        "rPr", "pPr", "del", "moveFrom", "instrText", "object",
        "bookmarkStart", "bookmarkEnd", "commentRangeStart", "commentRangeEnd",
        "commentReference", "proofErr",
      ].includes(tag)) return [];

      if (tag === "AlternateContent") {
        const imgs = extractImagesFromDrawing(node, effPPr.textAlign);
        if (imgs.length) return imgs;
        const pick = named(node, "Choice") ?? named(node, "Fallback");
        return pick ? children(pick).flatMap((c) => inline(c, curRunProps, linkHref, depth + 1)) : [];
      }
      if (tag === "drawing") return extractImagesFromDrawing(node, effPPr.textAlign);
      if (tag === "pict") return extractImagesFromPict(node, effPPr.textAlign);

      if (tag === "t") {
        let marks = runPropsToMarks(curRunProps);
        if (linkHref) marks = addMark(marks, "link", { href: linkHref });
        return text(node.textContent ?? "", marks);
      }
      if (tag === "noBreakHyphen") {
        let marks = runPropsToMarks(curRunProps);
        if (linkHref) marks = addMark(marks, "link", { href: linkHref });
        return text("-", marks);
      }
      if (tag === "softHyphen") {
        let marks = runPropsToMarks(curRunProps);
        if (linkHref) marks = addMark(marks, "link", { href: linkHref });
        return text("\u00ad", marks);
      }
      if (tag === "br") {
        if ((attr(node, "type") ?? "").toLowerCase() === "page") return [{ type: "pageBreak" }];
        return [{ type: "hardBreak" }];
      }
      if (tag === "cr") return [{ type: "hardBreak" }];
      if (tag === "tab" || tag === "ptab") {
        const ptabRight = tag === "ptab" && ["right", "end"].includes((attr(node, "alignment") ?? "").toLowerCase());
        if (hasRightTab || ptabRight) {
          usedRightTab = true;
          return [{ type: "tabStop", attrs: { align: "right" } }];
        }
        let marks = runPropsToMarks(curRunProps);
        if (linkHref) marks = addMark(marks, "link", { href: linkHref });
        return text("\t", marks);
      }

      if (tag === "r") {
        const directRP = parseRunProps(named(node, "rPr"), theme);
        const charStyleRP = directRP.rStyle ? styleSheet.resolve(directRP.rStyle).rPr : {};
        const nextRP = mergeRunProps(mergeRunProps(curRunProps, charStyleRP), directRP);
        return children(node).flatMap((c) => inline(c, nextRP, linkHref, depth + 1));
      }
      if (tag === "hyperlink") {
        const rid = qattr(node, "r:id") ?? attr(node, "id");
        const href = rid ? links.get(rid) : undefined;
        return children(node).flatMap((c) => inline(c, curRunProps, href ?? linkHref, depth + 1));
      }
      if (tag === "sdt" || tag === "smartTag" || tag === "ins" || tag === "customXml" || tag === "moveTo" || tag === "fldSimple") {
        return unwrapChildren(node).flatMap((c) => inline(c, curRunProps, linkHref, depth + 1));
      }
      return children(node).flatMap((c) => inline(c, curRunProps, linkHref, depth + 1));
    }

    const rawTokens = children(el).flatMap((c) => inline(c, baseRunProps, undefined, 0));

    const headingLevel = headingLevelFor(styleId, effPPr, resolvedStyle.name);
    const numId = effPPr.numId;
    const ilvl = Math.max(0, Math.min(8, effPPr.ilvl ?? 0));
    let listMeta: ListBlock["list"] | undefined;
    if (numId && numId !== "0") {
      const kind = numbering.get(numId)?.get(ilvl) ?? numbering.get(numId)?.get(0);
      if (kind !== "none") {
        listMeta = { kind: kind ?? "bulletList", level: ilvl };
      }
    }

    // Build paragraph / heading attrs.
    // OOXML defaults omitted before/after spacing to 0pt (not CSS's 0.7em), and
    // list items already get indentation from <ul>/<ol> nesting so we strip Word's
    // hanging/left list indent to prevent double indentation.
    const pAttrs: Record<string, unknown> = {};
    if (effPPr.textAlign) pAttrs.textAlign = effPPr.textAlign;
    pAttrs.lineHeight = effPPr.lineHeight ?? "1.15";
    pAttrs.spaceBefore = effPPr.spaceBefore ?? "0pt";
    pAttrs.spaceAfter = effPPr.spaceAfter ?? "0pt";
    if (!listMeta) {
      if (effPPr.indentLeft !== undefined) pAttrs.indentLeft = effPPr.indentLeft;
      if (effPPr.firstLineIndent !== undefined) pAttrs.firstLineIndent = effPPr.firstLineIndent;
    }
    if (effPPr.indentRight !== undefined) pAttrs.indentRight = effPPr.indentRight;
    if (typeof effPPr.borderBottom === "string") pAttrs.borderBottom = effPPr.borderBottom;
    if (typeof effPPr.borderTop === "string") pAttrs.borderTop = effPPr.borderTop;
    if (typeof effPPr.backgroundColor === "string") pAttrs.backgroundColor = effPPr.backgroundColor;

    // Split around block-level tokens (`docImage`, `pageBreak`)
    const out: ListBlock[] = [];
    if (effPPr.pageBreakBefore) out.push({ node: { type: "pageBreak" } });

    const segments: Array<{ kind: "inline"; content: JSONContent[] } | { kind: "block"; node: JSONContent }> = [];
    let current: JSONContent[] = [];
    const flushInline = () => {
      if (current.length) {
        segments.push({ kind: "inline", content: current });
        current = [];
      }
    };
    for (const tok of rawTokens) {
      if (tok.type === "docImage" || tok.type === "pageBreak") {
        flushInline();
        segments.push({ kind: "block", node: tok });
      } else {
        current.push(tok);
      }
    }
    flushInline();

    const makeTextBlock = (content: JSONContent[], isFirst: boolean): ListBlock => {
      const attrs = { ...pAttrs };
      let finalContent = content;

      // Detect classic Word/Google Docs resume layout where 2+ default <w:tab/>
      // (often mixed with space runs) push a date/location to the right margin
      // without an explicit <w:tabs><w:tab w:val="right"/></w:tabs>.
      if (!listMeta && !usedRightTab && finalContent.length >= 2) {
        const isTabToken = (n: JSONContent) => n.type === "text" && n.text === "\t";
        const isWsOnly = (n: JSONContent) => n.type === "text" && /^[\t ]+$/.test(n.text ?? "");
        const firstTab = finalContent.findIndex(isTabToken);
        if (firstTab >= 0) {
          let lastTab = -1;
          for (let k = finalContent.length - 1; k >= 0; k--) {
            if (isTabToken(finalContent[k])) { lastTab = k; break; }
          }
          let tabCount = 0;
          let onlyWsBetween = true;
          for (let k = firstTab; k <= lastTab; k++) {
            if (isTabToken(finalContent[k])) tabCount++;
            else if (!isWsOnly(finalContent[k])) { onlyWsBetween = false; break; }
          }
          if (tabCount >= 2 && onlyWsBetween) {
            let leftEnd = firstTab;
            while (leftEnd > 0 && isWsOnly(finalContent[leftEnd - 1])) leftEnd--;
            let rightStart = lastTab + 1;
            while (rightStart < finalContent.length && isWsOnly(finalContent[rightStart])) rightStart++;
            const leftPart = finalContent.slice(0, leftEnd);
            const rightPart = finalContent.slice(rightStart);
            const hasLeft = leftPart.some((n) => n.type !== "text" || (n.text?.trim().length ?? 0) > 0);
            const hasRight = rightPart.some((n) => n.type !== "text" || (n.text?.trim().length ?? 0) > 0);
            if (hasLeft && hasRight) {
              const lastL = leftPart[leftPart.length - 1];
              if (lastL?.type === "text" && lastL.text) {
                leftPart[leftPart.length - 1] = { ...lastL, text: lastL.text.replace(/[ \t]+$/, "") };
              }
              const firstR = rightPart[0];
              if (firstR?.type === "text" && firstR.text) {
                rightPart[0] = { ...firstR, text: firstR.text.replace(/^[ \t]+/, "") };
              }
              finalContent = [
                ...leftPart.filter((n) => n.type !== "text" || (n.text?.length ?? 0) > 0),
                { type: "tabStop", attrs: { align: "right" } },
                ...rightPart.filter((n) => n.type !== "text" || (n.text?.length ?? 0) > 0),
              ];
              attrs.tabSplit = true;
            }
          }
        }
      }

      if (usedRightTab && finalContent.some((n) => n.type === "tabStop" && n.attrs?.align === "right")) {
        attrs.tabSplit = true;
      }
      const node: JSONContent = headingLevel
        ? { type: "heading", attrs: { ...attrs, level: Math.min(6, Math.max(1, headingLevel)) }, ...(finalContent.length ? { content: finalContent } : {}) }
        : paragraph(finalContent, attrs);
      return { node, ...(isFirst && listMeta ? { list: listMeta } : {}) };
    };

    const hasBlockTokens = segments.some((s) => s.kind === "block");
    if (!hasBlockTokens) {
      out.push(makeTextBlock(rawTokens, true));
    } else {
      let emittedText = false;
      for (const seg of segments) {
        if (seg.kind === "block") {
          out.push({ node: seg.node });
        } else {
          const hasMeaningful = seg.content.some((n) => n.type !== "text" || (n.text?.trim().length ?? 0) > 0);
          if (hasMeaningful) {
            out.push(makeTextBlock(seg.content, !emittedText));
            emittedText = true;
          }
        }
      }
    }
    return out;
  }

  function parseTable(tbl: XmlElement, depth: number): ListBlock | null {
    const directTblPr = parseTableProps(named(tbl, "tblPr"), theme);
    const styleTblPr = directTblPr.tblStyle ? styleSheet.resolve(directTblPr.tblStyle).tblPr : {};
    const effTblPr = mergeTableProps(styleTblPr, directTblPr);

    // Determine borderStyle ("none" vs "default")
    const isGridStyle = (effTblPr.tblStyle ?? "").toLowerCase().includes("grid");
    const sides = effTblPr.borders;
    let borderStyle: "default" | "none" | undefined;
    if (sides) {
      const hasVisible = Object.values(sides).some((v) => typeof v === "string");
      borderStyle = hasVisible ? "default" : "none";
    } else if (!isGridStyle) {
      borderStyle = "none";
    }

    // Collect rows (unwrapping sdt/ins around tr)
    const trList: XmlElement[] = [];
    const collectTr = (parent: XmlElement) => {
      for (const c of children(parent)) {
        if (c.localName === "tr") trList.push(c);
        else if (["sdt", "smartTag", "ins", "customXml"].includes(c.localName)) collectTr(
          c.localName === "sdt" ? named(c, "sdtContent") ?? c : c,
        );
      }
    };
    collectTr(tbl);
    if (!trList.length) return null;

    // Determine grid column widths in px
    const tblGrid = named(tbl, "tblGrid");
    const gridColsTwips = tblGrid
      ? allNamed(tblGrid, "gridCol").map((g) => Number(attr(g, "w") ?? 0))
      : [];
    const tblWEl = named(named(tbl, "tblPr"), "tblW");
    const tblWType = attr(tblWEl, "type")?.toLowerCase();
    const tblWVal = Number(attr(tblWEl, "w") ?? 0);

    let gridPx: number[] = gridColsTwips.filter((v) => Number.isFinite(v) && v > 0).map((tw) => tw / 15);
    if (!gridPx.length) {
      // Fallback: derive from first row's tcW
      const firstCells = children(trList[0]).filter((c) => c.localName === "tc");
      const derived: number[] = [];
      for (const cell of firstCells) {
        const tcPr = named(cell, "tcPr");
        const span = Math.max(1, Number(attr(named(tcPr, "gridSpan"), "val") ?? 1));
        const tcW = named(tcPr, "tcW");
        const w = Number(attr(tcW, "w") ?? 0);
        const type = (attr(tcW, "type") ?? "dxa").toLowerCase();
        if (w > 0) {
          const totalCellPx = type === "pct" ? (w / 5000) * CONTENT_WIDTH_PX : w / 15;
          for (let k = 0; k < span; k++) derived.push(totalCellPx / span);
        } else {
          for (let k = 0; k < span; k++) derived.push(0);
        }
      }
      if (derived.some((v) => v > 0)) gridPx = derived;
    }

    if (gridPx.length) {
      const sum = gridPx.reduce((a, b) => a + b, 0);
      const isFullPct = tblWType === "pct" && tblWVal >= 4500;
      if (sum > 0 && (sum > CONTENT_WIDTH_PX || isFullPct)) {
        const scale = CONTENT_WIDTH_PX / sum;
        const scaled = gridPx.map((w) => Math.max(24, Math.round(w * scale)));
        const diff = CONTENT_WIDTH_PX - scaled.reduce((a, b) => a + b, 0);
        if (scaled.length) scaled[scaled.length - 1] = Math.max(24, scaled[scaled.length - 1] + diff);
        gridPx = scaled;
      } else {
        gridPx = gridPx.map((w) => (w > 0 ? Math.max(24, Math.round(w)) : 0));
      }
    }

    // Track vertical merges: column index -> { cellNode, span }
    const activeVMerge = new Map<number, { cell: Record<string, unknown>; attrs: Record<string, unknown> }>();
    const rows: JSONContent[] = [];

    for (const r of trList) {
      const trPr = named(r, "trPr");
      const isHeaderRow = !!named(trPr, "tblHeader");
      const rowCells: JSONContent[] = [];
      let colIdx = 0;

      const tcList: XmlElement[] = [];
      const collectTc = (parent: XmlElement) => {
        for (const c of children(parent)) {
          if (c.localName === "tc") tcList.push(c);
          else if (["sdt", "smartTag", "ins", "customXml"].includes(c.localName)) collectTc(
            c.localName === "sdt" ? named(c, "sdtContent") ?? c : c,
          );
        }
      };
      collectTc(r);

      for (const tc of tcList) {
        const tcPr = named(tc, "tcPr");
        const gridSpanRaw = Number(attr(named(tcPr, "gridSpan"), "val") ?? 1);
        const colspan = Number.isFinite(gridSpanRaw) && gridSpanRaw > 1 ? Math.round(gridSpanRaw) : 1;

        const vMergeEl = named(tcPr, "vMerge");
        const vMergeVal = vMergeEl ? (attr(vMergeEl, "val") ?? "continue").toLowerCase() : undefined;

        if (vMergeVal === "continue") {
          const origin = activeVMerge.get(colIdx);
          if (origin) {
            origin.attrs.rowspan = ((origin.attrs.rowspan as number) || 1) + 1;
          }
          colIdx += colspan;
          continue;
        }

        // Clear any stale vMerge entries covered by this non-continue cell
        for (let k = 0; k < colspan; k++) activeVMerge.delete(colIdx + k);

        const cellAttrs: Record<string, unknown> = {};
        if (colspan > 1) cellAttrs.colspan = colspan;

        // colwidth
        if (gridPx.length >= colIdx + colspan) {
          const widths = gridPx.slice(colIdx, colIdx + colspan);
          if (widths.every((w) => w > 0)) cellAttrs.colwidth = widths;
        } else {
          const tcW = named(tcPr, "tcW");
          const w = Number(attr(tcW, "w") ?? 0);
          const type = (attr(tcW, "type") ?? "dxa").toLowerCase();
          if (w > 0) {
            const totalPx = Math.max(24, Math.round(type === "pct" ? (w / 5000) * CONTENT_WIDTH_PX : w / 15));
            const each = Math.round(totalPx / colspan);
            cellAttrs.colwidth = Array.from({ length: colspan }, () => each);
          }
        }

        // Shading
        const shd = named(tcPr, "shd");
        if (shd) {
          const bg = resolveThemeColor(
            theme,
            attr(shd, "fill"),
            attr(shd, "themeFill"),
            attr(shd, "themeFillTint"),
            attr(shd, "themeFillShade"),
          );
          if (bg) cellAttrs.backgroundColor = bg;
        }

        // Vertical align
        const vAlign = attr(named(tcPr, "vAlign"), "val")?.toLowerCase();
        if (vAlign === "top") cellAttrs.verticalAlign = "top";
        else if (vAlign === "center") cellAttrs.verticalAlign = "middle";
        else if (vAlign === "bottom") cellAttrs.verticalAlign = "bottom";

        // Borders
        const tcBorders = parseBorders(named(tcPr, "tcBorders"), theme);
        if (tcBorders) {
          if (typeof tcBorders.top === "string") cellAttrs.borderTop = tcBorders.top;
          if (typeof tcBorders.right === "string") cellAttrs.borderRight = tcBorders.right;
          if (typeof tcBorders.bottom === "string") cellAttrs.borderBottom = tcBorders.bottom;
          if (typeof tcBorders.left === "string") cellAttrs.borderLeft = tcBorders.left;
        }

        const content = blocks(tc, depth + 1);
        const cellNode: JSONContent = {
          type: isHeaderRow ? "tableHeader" : "tableCell",
          ...(Object.keys(cellAttrs).length ? { attrs: cellAttrs } : {}),
          content: content.length ? content : [paragraph()],
        };

        if (vMergeVal === "restart") {
          for (let k = 0; k < colspan; k++) {
            activeVMerge.set(colIdx + k, { cell: cellNode, attrs: cellAttrs });
          }
        }

        rowCells.push(cellNode);
        colIdx += colspan;
      }

      if (rowCells.length) rows.push({ type: "tableRow", content: rowCells });
    }

    if (!rows.length) return null;
    return {
      node: {
        type: "table",
        ...(borderStyle ? { attrs: { borderStyle } } : {}),
        content: rows,
      },
    };
  }

  function collectBlocks(el: XmlElement, depth: number): ListBlock[] {
    if (++visited > MAX_NODES || depth > 64) throw Error("Document is too complex.");
    const out: ListBlock[] = [];
    for (const c of children(el)) {
      const tag = c.localName;
      if (tag === "p") out.push(...parseParagraph(c));
      else if (tag === "tbl") {
        const tbl = parseTable(c, depth + 1);
        if (tbl) out.push(tbl);
      } else if (tag === "sdt") {
        const content = named(c, "sdtContent");
        if (content) out.push(...collectBlocks(content, depth + 1));
      } else if (tag === "smartTag" || tag === "ins" || tag === "customXml" || tag === "moveTo") {
        out.push(...collectBlocks(c, depth + 1));
      } else if (tag === "AlternateContent") {
        const pick = named(c, "Choice") ?? named(c, "Fallback");
        if (pick) out.push(...collectBlocks(pick, depth + 1));
      }
      // del, moveFrom, sectPr, bookmarkStart/End skipped
    }
    return out;
  }

  function blocks(el: XmlElement, depth = 0): JSONContent[] {
    const collected = collectBlocks(el, depth);
    // ECMA-376 §17.3.1.24: consecutive paragraphs with identical bottom borders
    // collapse the border between them, rendering only on the final paragraph.
    for (let i = 0; i < collected.length - 1; i++) {
      const a = collected[i];
      const b = collected[i + 1];
      if (!a.list && !b.list && a.node.attrs?.borderBottom && a.node.attrs.borderBottom === b.node.attrs?.borderBottom) {
        delete a.node.attrs.borderBottom;
      }
    }
    return withLists(collected);
  }

  const content = blocks(body);
  return {
    doc: { type: "doc", content: content.length ? content : [paragraph()] },
    ...(pageSetup ? { pageSetup } : {}),
  };
}

// --- ODT Parser ---
function odt(parts: Map<string, string>): JSONContent {
  const doc = parseXml(parts.get("content.xml")!);
  const body = descendants(doc, "text")[0];
  if (!body) throw Error("ODT text body is missing.");
  const styles = new Map<string, { parent?: string; marks: Mark[]; align?: string }>();
  const listKinds = new Map<string, "bulletList" | "orderedList">();
  for (const source of [parts.get("styles.xml"), parts.get("content.xml")]) {
    if (!source) continue;
    const d = parseXml(source);
    for (const el of descendants(d, "style")) {
      const name = attr(el, "name");
      if (!name) continue;
      const p = named(el, "text-properties");
      const para = named(el, "paragraph-properties");
      let marks: Mark[] = [];
      if (attr(p, "font-weight") === "bold") marks.push({ type: "bold" });
      if (attr(p, "font-style") === "italic") marks.push({ type: "italic" });
      if (attr(p, "text-underline-style") && attr(p, "text-underline-style") !== "none") marks.push({ type: "underline" });
      if (attr(p, "text-line-through-style") && attr(p, "text-line-through-style") !== "none") marks.push({ type: "strike" });
      marks = [...marks, ...formatMark({
        fontFamily: attr(p, "font-family") ?? "",
        fontSize: attr(p, "font-size") ?? "",
        color: attr(p, "color") ?? "",
        backgroundColor: attr(p, "background-color") ?? "",
      })];
      const align = attr(para, "text-align");
      styles.set(name, {
        parent: attr(el, "parent-style-name"),
        marks,
        align: align === "start" ? "left" : align === "end" ? "right" : align,
      });
    }
    for (const el of descendants(d, "list-style")) {
      const name = attr(el, "name");
      if (name) listKinds.set(name, named(el, "list-level-style-number") ? "orderedList" : "bulletList");
    }
  }
  function style(name?: string, seen = new Set<string>()): { marks: Mark[]; align?: string } {
    if (!name || seen.has(name) || seen.size > 32) return { marks: [] };
    seen.add(name);
    const s = styles.get(name);
    if (!s) return { marks: [] };
    const parent = style(s.parent, seen);
    return {
      marks: [...parent.marks.filter((m) => !s.marks.some((n) => n.type === m.type)), ...s.marks],
      align: s.align ?? parent.align,
    };
  }
  let count = 0;
  function tick(depth: number) {
    if (++count > MAX_NODES || depth > 64) throw Error("Document is too complex.");
  }
  function inline(el: XmlNode, marks: Mark[], depth: number): JSONContent[] {
    tick(depth);
    if (el.nodeType === 3) return text(el.textContent ?? "", marks);
    const tag = el.localName;
    if (tag === "s") return text(" ".repeat(Math.max(1, Math.min(1000, Number(attr(el, "c")) || 1))), marks);
    if (tag === "tab") return text("\t", marks);
    if (tag === "line-break") return [{ type: "hardBreak" }];
    if (["annotation", "change-start", "change-end", "frame"].includes(tag)) return [];
    const styled = style(attr(el, "style-name")).marks;
    let next = [...marks.filter((m) => !styled.some((n) => n.type === m.type)), ...styled];
    if (tag === "a") {
      const href = safeLink(attr(el, "href"));
      if (href) next = addMark(next, "link", { href });
    }
    return el.childNodes.flatMap((c) => inline(c, next, depth + 1));
  }
  function block(e: XmlElement, depth: number, inheritedList?: "bulletList" | "orderedList"): JSONContent[] {
    tick(depth);
    const tag = e.localName;
    if (tag === "p" || tag === "h") {
      const s = style(attr(e, "style-name"));
      const content = e.childNodes.flatMap((c) => inline(c, s.marks, depth + 1));
      const attrs = s.align && ["left", "right", "center", "justify"].includes(s.align) ? { textAlign: s.align } : {};
      return [
        tag === "h"
          ? { type: "heading", attrs: { ...attrs, level: Math.max(1, Math.min(6, Number(attr(e, "outline-level")) || 1)) }, content }
          : paragraph(content, attrs),
      ];
    }
    if (tag === "list") {
      const kind = listKinds.get(attr(e, "style-name") ?? "") ?? inheritedList ?? "bulletList";
      const items = children(e).filter((c) => c.localName === "list-item").map((item) => {
        const content = children(item).flatMap((c) => block(c, depth + 1, kind));
        if (content[0]?.type !== "paragraph") content.unshift(paragraph());
        return { type: "listItem", content };
      });
      return items.length ? [{ type: kind, content: items }] : [];
    }
    if (tag === "table") {
      const rows = children(e)
        .filter((r) => r.localName === "table-row" || r.localName === "table-header-rows")
        .flatMap((r) => (r.localName === "table-row" ? [r] : children(r).filter((c) => c.localName === "table-row")));
      const content = rows
        .map((r) => ({
          type: "tableRow",
          content: children(r).filter((c) => c.localName === "table-cell").map((c) => {
            const inside = children(c).flatMap((x) => block(x, depth + 1));
            return { type: "tableCell", content: inside.length ? inside : [paragraph()] };
          }),
        }))
        .filter((r) => r.content.length);
      return content.length ? [{ type: "table", content }] : [];
    }
    if (["section", "text"].includes(tag)) return children(e).flatMap((c) => block(c, depth + 1));
    return [];
  }
  const content = block(body, 0);
  return { type: "doc", content: content.length ? content : [paragraph()] };
}

// --- HTML Parser ---
function html(source: string, warn?: (message: string) => void): JSONContent {
  if (source.length > MAX_XML) throw Error("HTML is too large.");
  // Template contents stay inert. Only recognized nodes and safe links are copied.
  const template = document.createElement("template");
  template.innerHTML = source;
  if (template.content.querySelector("img, video, audio, svg, iframe, object, embed")) warn?.("Embedded images and media were omitted.");
  let count = 0;
  function tick(depth: number) {
    if (++count > MAX_NODES || depth > 64) throw Error("Document is too complex.");
  }
  function inline(node: Node, marks: Mark[], depth: number): JSONContent[] {
    tick(depth);
    if (node.nodeType === 3) return text((node.textContent ?? "").replace(/\s+/g, " "), marks);
    if (node.nodeType !== 1) return [];
    const el = node as HTMLElement;
    const tag = el.localName;
    if (["script", "style", "iframe", "object", "embed", "svg", "math", "template"].includes(tag)) return [];
    if (tag === "br") return [{ type: "hardBreak" }];
    let next = marks;
    const types: Record<string, string> = {
      b: "bold", strong: "bold", i: "italic", em: "italic", u: "underline",
      s: "strike", del: "strike", code: "code", sup: "superscript", sub: "subscript",
    };
    if (types[tag]) next = addMark(next, types[tag]);
    if (tag === "mark") {
      next = mergeDocTextFormat(next, { backgroundColor: "#fff59d" });
    }
    if (tag === "a") {
      const href = safeLink(el.getAttribute("href") ?? undefined);
      if (href) next = addMark(next, "link", { href });
    }
    const css = el.style;
    if (css) {
      if (css.fontWeight === "bold" || Number(css.fontWeight) >= 600) next = addMark(next, "bold");
      if (css.fontStyle === "italic") next = addMark(next, "italic");
      if (css.textDecoration.includes("underline")) next = addMark(next, "underline");
      if (css.textDecoration.includes("line-through")) next = addMark(next, "strike");
      if (css.verticalAlign === "super") next = addMark(next, "superscript");
      if (css.verticalAlign === "sub") next = addMark(next, "subscript");
      const textTransform = ["uppercase", "lowercase", "capitalize"].includes(css.textTransform)
        ? (css.textTransform as TextTransform)
        : css.fontVariant === "small-caps"
          ? "small-caps"
          : undefined;
      next = mergeDocTextFormat(next, {
        fontFamily: css.fontFamily || undefined,
        fontSize: css.fontSize || undefined,
        color: parseCssColor(css.color),
        backgroundColor: parseCssColor(css.backgroundColor),
        textTransform,
      });
    }
    return Array.from(el.childNodes).flatMap((c) => inline(c, next, depth + 1));
  }
  const blockTags = new Set(["p", "div", "section", "article", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "blockquote", "pre", "hr"]);
  function blocks(nodes: Node[], depth: number): JSONContent[] {
    tick(depth);
    const out: JSONContent[] = [];
    let pending: JSONContent[] = [];
    const flush = () => {
      if (pending.some((c) => c.type !== "text" || c.text?.trim())) out.push(paragraph(pending));
      pending = [];
    };
    const htmlChildren = (el: HTMLElement) => Array.from(el.children) as HTMLElement[];
    for (const n of nodes) {
      const el = n.nodeType === 1 ? (n as HTMLElement) : null;
      if (!el || !blockTags.has(el.localName)) {
        pending.push(...inline(n, [], depth + 1));
        continue;
      }
      flush();
      const tag = el.localName;
      if (tag === "ul" || tag === "ol") {
        const items = htmlChildren(el).filter((c) => c.localName === "li").map((li) => {
          const content = blocks(Array.from(li.childNodes), depth + 1);
          if (content[0]?.type !== "paragraph") content.unshift(paragraph());
          return { type: "listItem", content };
        });
        if (items.length) out.push({ type: tag === "ul" ? "bulletList" : "orderedList", content: items });
      } else if (tag === "table") {
        const trs = Array.from(el.querySelectorAll("tr"));
        const rows = trs.map((row) => ({
          type: "tableRow",
          content: htmlChildren(row).filter((c) => c.localName === "td" || c.localName === "th").map((c) => {
            const content = blocks(Array.from(c.childNodes), depth + 1);
            const cellAttrs: Record<string, unknown> = {};
            const cs = Number(c.getAttribute("colspan") ?? 1);
            if (Number.isFinite(cs) && cs > 1) cellAttrs.colspan = Math.round(cs);
            const rs = Number(c.getAttribute("rowspan") ?? 1);
            if (Number.isFinite(rs) && rs > 1) cellAttrs.rowspan = Math.round(rs);
            const bg = parseCssColor(c.style.backgroundColor);
            if (bg) cellAttrs.backgroundColor = bg;
            const va = c.style.verticalAlign;
            if (va === "top" || va === "middle" || va === "bottom") cellAttrs.verticalAlign = va;
            return {
              type: c.localName === "th" ? "tableHeader" : "tableCell",
              ...(Object.keys(cellAttrs).length ? { attrs: cellAttrs } : {}),
              content: content.length ? content : [paragraph()],
            };
          }),
        })).filter((r) => r.content.length);
        const tableAttrs: Record<string, unknown> = {};
        if (el.style.border === "none" || el.style.borderWidth === "0px" || el.getAttribute("border") === "0") {
          tableAttrs.borderStyle = "none";
        }
        if (rows.length) out.push({ type: "table", ...(Object.keys(tableAttrs).length ? { attrs: tableAttrs } : {}), content: rows });
      } else if (tag === "blockquote") {
        const content = blocks(Array.from(el.childNodes), depth + 1);
        if (content.length) out.push({ type: "blockquote", content });
      } else if (tag === "pre") {
        const value = el.textContent ?? "";
        out.push({ type: "codeBlock", ...(value ? { content: text(value) } : {}) });
      } else if (tag === "hr") out.push({ type: "horizontalRule" });
      else if ((tag === "div" || tag === "section" || tag === "article") && htmlChildren(el).some((c) => blockTags.has(c.localName))) {
        out.push(...blocks(Array.from(el.childNodes), depth + 1));
      } else {
        const content = Array.from(el.childNodes).flatMap((c) => inline(c, [], depth + 1));
        const rawAlign = el.style.textAlign || el.getAttribute("align") || "";
        const align = rawAlign === "start" ? "left" : rawAlign === "end" ? "right" : rawAlign;
        const attrs: Record<string, unknown> = {};
        if (["left", "center", "right", "justify"].includes(align)) attrs.textAlign = align;
        const bg = parseCssColor(el.style.backgroundColor);
        if (bg) attrs.backgroundColor = bg;
        out.push(
          /^h[1-6]$/.test(tag)
            ? { type: "heading", attrs: { ...attrs, level: Math.min(6, Math.max(1, Number(tag[1]))) }, content }
            : paragraph(content, attrs),
        );
      }
    }
    flush();
    return out;
  }
  const content = blocks(Array.from(template.content.childNodes), 0);
  return { type: "doc", content: content.length ? content : [paragraph()] };
}

/** Parse locally into editable Tiptap content plus extracted page setup metadata. */
export async function importDocumentWithMeta(
  file: File,
  warn?: (message: string) => void,
): Promise<{ doc: JSONContent; pageSetup?: PageSetup }> {
  validateWorkspaceFile(file, "docs");
  const ext = file.name.split(".").at(-1)?.toLowerCase();
  if (ext === "docx") {
    const { xmlParts, mediaParts, skippedMedia } = readArchive(new Uint8Array(await file.arrayBuffer()), "docx", true);
    if (skippedMedia.length) {
      warn?.(
        skippedMedia.includes("oversized")
          ? "Some oversized embedded images were omitted."
          : "Some unsupported embedded media was omitted.",
      );
    }
    const result = docx(xmlParts, mediaParts);
    return {
      doc: result.doc.content?.length ? result.doc : { type: "doc", content: [paragraph()] },
      pageSetup: result.pageSetup,
    };
  }
  if (ext === "odt") {
    const parts = documentParts(new Uint8Array(await file.arrayBuffer()), "odt", warn);
    const doc = odt(parts);
    return { doc: doc.content?.length ? doc : { type: "doc", content: [paragraph()] } };
  }
  if (ext === "html" || ext === "htm") return { doc: html(await file.text(), warn) };
  if (ext === "md" || ext === "markdown") {
    const [{ MarkdownManager }, { default: StarterKit }, { TableKit }] = await Promise.all([
      import("@tiptap/markdown"), import("@tiptap/starter-kit"), import("@tiptap/extension-table"),
    ]);
    const doc = new MarkdownManager({
      extensions: [StarterKit.configure({ link: { openOnClick: false } }), TableKit],
    }).parse(await file.text());
    return { doc };
  }
  if (ext === "txt") {
    const source = await file.text();
    return { doc: { type: "doc", content: source.split(/\r?\n/).map((line) => paragraph(text(line))) } };
  }
  throw Error("Choose a DOCX, ODT, HTML or TXT file.");
}

/** Parse locally into editable Tiptap content. No source markup is inserted into the page. */
export async function importDocument(file: File, warn?: (message: string) => void): Promise<JSONContent> {
  const { doc } = await importDocumentWithMeta(file, warn);
  return doc;
}
