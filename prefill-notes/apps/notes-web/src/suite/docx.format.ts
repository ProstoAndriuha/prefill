import type { JSONContent } from "@tiptap/react";
import type { PageSetup } from "./document-import.ts";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const attr = (s: string) => esc(s).replace(/"/g, "&quot;");

type Mark = { type?: string; attrs?: Record<string, unknown> };

export type Node = JSONContent & { marks?: Mark[] };

export const PAPER_SIZES: Record<PageSetup["paper"], { w: number; h: number }> = {
  letter: { w: 12240, h: 15840 },
  a4: { w: 11906, h: 16838 },
  legal: { w: 12240, h: 20160 },
};

const WORD_HIGHLIGHT_BY_HEX: Record<string, string> = {
  ffff00: "yellow",
  "00ff00": "green",
  "00ffff": "cyan",
  ff00ff: "magenta",
  "0000ff": "blue",
  ff0000: "red",
  "000080": "darkBlue",
  "008080": "darkCyan",
  "008000": "darkGreen",
  "800080": "darkMagenta",
  "800000": "darkRed",
  "808000": "darkYellow",
  "808080": "darkGray",
  c0c0c0: "lightGray",
  "000000": "black",
  ffffff: "white",
};

export const EXT_CONTENT_TYPE: Record<string, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export function parsePt(raw: unknown): number | undefined {
  if (typeof raw !== "string") return undefined;
  const m = /^(-?\d+(?:\.\d+)?)pt$/i.exec(raw.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
}

export const ptToTwips = (pt: number) => Math.round(pt * 20);

export function cssBorderToWord(side: string, raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed === "none") return `<w:${side} w:val="none"/>`;
  const m = /^(\d+(?:\.\d+)?)(px|pt)\s+(solid|dashed|dotted|double)\s+#([0-9a-f]{6})$/i.exec(trimmed);
  if (!m) return undefined;
  const widthVal = Number(m[1]);
  const pt = m[2].toLowerCase() === "px" ? widthVal * 0.75 : widthVal;
  const sz = Math.max(2, Math.round(pt * 8));
  const style = m[3].toLowerCase() === "double" ? "double" : m[3].toLowerCase() === "dashed" ? "dashed" : m[3].toLowerCase() === "dotted" ? "dotted" : "single";
  return `<w:${side} w:val="${style}" w:sz="${sz}" w:space="2" w:color="${m[4]}"/>`;
}

export function textRuns(text: string, marks: Mark[] = []): { xml: string; link?: string } {
  const href = marks.find((m) => m.type === "link")?.attrs?.href;
  const link = typeof href === "string" && /^(https?:|mailto:)/i.test(href) ? href : undefined;
  const format = marks.find((m) => m.type === "docTextFormat")?.attrs;
  // Emit <w:rPr> children in OOXML schema order for strict Word compatibility.
  const props: string[] = [];
  if (marks.some((m) => m.type === "code")) props.push('<w:rStyle w:val="Code"/>');
  if (typeof format?.fontFamily === "string" && format.fontFamily.trim()) {
    const f = attr(format.fontFamily.replace(/["']/g, "").trim());
    props.push(`<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>`);
  }
  if (marks.some((m) => m.type === "bold")) props.push("<w:b/>");
  if (marks.some((m) => m.type === "italic")) props.push("<w:i/>");
  if (format?.textTransform === "uppercase") props.push("<w:caps/>");
  else if (format?.textTransform === "small-caps") props.push("<w:smallCaps/>");
  if (marks.some((m) => m.type === "strike")) props.push("<w:strike/>");
  if (typeof format?.color === "string" && /^#[0-9a-f]{6}$/i.test(format.color)) {
    props.push(`<w:color w:val="${format.color.slice(1)}"/>`);
  }
  const sizePt = parsePt(format?.fontSize);
  if (sizePt !== undefined && sizePt >= 6 && sizePt <= 96) {
    const halfPts = Math.round(sizePt * 2);
    props.push(`<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/>`);
  }
  const bg = typeof format?.backgroundColor === "string" && /^#[0-9a-f]{6}$/i.test(format.backgroundColor)
    ? format.backgroundColor.slice(1).toLowerCase()
    : undefined;
  const hlName = bg ? WORD_HIGHLIGHT_BY_HEX[bg] : undefined;
  if (hlName) props.push(`<w:highlight w:val="${hlName}"/>`);
  if (marks.some((m) => m.type === "underline")) props.push('<w:u w:val="single"/>');
  if (marks.some((m) => m.type === "superscript")) props.push('<w:vertAlign w:val="superscript"/>');
  else if (marks.some((m) => m.type === "subscript")) props.push('<w:vertAlign w:val="subscript"/>');
  if (bg && !hlName) props.push(`<w:shd w:val="clear" w:color="auto" w:fill="${bg}"/>`);

  const rPr = props.length ? `<w:rPr>${props.join("")}</w:rPr>` : "";
  const body = text
    .split("\n")
    .map((line, i) => (i ? "<w:br/>" : "") + `<w:t xml:space="preserve">${esc(line)}</w:t>`)
    .join("");
  return { xml: `<w:r>${rPr}${body}</w:r>`, link };
}

export function decodeDataUri(src: string): { data: Uint8Array; ext: string } | null {
  const m = /^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(src);
  if (!m) return null;
  const ext = m[1].toLowerCase() === "jpg" ? "jpeg" : m[1].toLowerCase();
  try {
    const binary = atob(m[2].replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { data: bytes, ext };
  } catch {
    return null;
  }
}

export function imageDimensions(bytes: Uint8Array, ext: string): { width: number; height: number } | null {
  if (ext === "png" && bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    if (width > 0 && height > 0) return { width, height };
  }
  if (ext === "gif" && bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49) {
    const width = bytes[6] | (bytes[7] << 8);
    const height = bytes[8] | (bytes[9] << 8);
    if (width > 0 && height > 0) return { width, height };
  }
  if ((ext === "jpeg" || ext === "jpg") && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = (bytes[i + 5] << 8) | bytes[i + 6];
        const width = (bytes[i + 7] << 8) | bytes[i + 8];
        if (width > 0 && height > 0) return { width, height };
        break;
      }
      const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
      if (segLen < 2) break;
      i += 2 + segLen;
    }
  }
  return null;
}

export type Preview = { png: Uint8Array; width: number; height: number };

export type DocxEmbed =
  | { type: "attachment"; name: string; image?: Preview }
  | { type: "sheetEmbed"; name: string; rows?: string[][] };

export type MediaEntry = { id: string; path: string; bytes: Uint8Array; ext: string };
