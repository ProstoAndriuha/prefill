import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode } from "react";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type Editor, type JSONContent, type NodeViewProps, type Range, type ReactNodeViewProps } from "@tiptap/react";
import { Extension, getTextBetween, getTextSerializersFromSchema, Mark, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import { Table, TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import type { IconName } from "../icons";
import { AppGlyph } from "../AppMenu";
import { formatBytes } from "../format";
import { fileKind } from "../notes/files";
import { usePhone } from "../device";
import { modKey } from "../platform";
import { base64ToBytes, type SharedAttachment } from "./share";
import { bytes, download, isFile, type Data, type Item } from "./storage";
import { docxBlob, type DocxEmbed } from "./docx";
import { countCharacters, countWords, formatWordCount } from "./word-count";
import { DocFind } from "./DocFind";
import { docDate } from "./docs-date";
import { deleteColumn, deleteRow } from "./docs-table";
import { CodeBlockCopy } from "./code-block-copy";
import { AttachmentErrorNotice, ChevronIcon, useAttachmentImage, useSheetPreview } from "./bits";
import { Modal } from "./Modal";
import { EditorGlyph } from "./EditorGlyph";
import { documentAccept, validateWorkspaceFile } from "./import-formats";
import "./docs-polish.css";
import { foldDocument, motionElement, motionRect } from "./product-motion";

// ── Page Setup types & helpers ──

export type PageSetup = {
  paper: "letter" | "a4" | "legal";
  orientation: "portrait" | "landscape";
  marginTop: number;    // inches
  marginRight: number;  // inches
  marginBottom: number; // inches
  marginLeft: number;   // inches
};

const DEFAULT_PAGE_SETUP: PageSetup = {
  paper: "letter",
  orientation: "portrait",
  marginTop: 1,
  marginRight: 1,
  marginBottom: 1,
  marginLeft: 1,
};

const PAPER_SIZES_IN: Record<PageSetup["paper"], { width: number; height: number; label: string; cssSize: string }> = {
  letter: { width: 8.5, height: 11, label: "US Letter (8.5 × 11 in)", cssSize: "8.5in 11in" },
  a4: { width: 210 / 25.4, height: 297 / 25.4, label: "A4 (210 × 297 mm)", cssSize: "210mm 297mm" },
  legal: { width: 8.5, height: 14, label: "Legal (8.5 × 14 in)", cssSize: "8.5in 14in" },
};

const MARGIN_PRESETS: { id: string; label: string; value: number }[] = [
  { id: "normal", label: "Normal (1\")", value: 1 },
  { id: "narrow", label: "Narrow (0.5\")", value: 0.5 },
  { id: "moderate", label: "Moderate (0.75\")", value: 0.75 },
  { id: "wide", label: "Wide (1.25\")", value: 1.25 },
];

function pageSetupDimensions(ps: PageSetup) {
  const base = PAPER_SIZES_IN[ps.paper] ?? PAPER_SIZES_IN.letter;
  const wIn = ps.orientation === "landscape" ? base.height : base.width;
  const hIn = ps.orientation === "landscape" ? base.width : base.height;
  const dpi = 96;
  return {
    widthPx: Math.round(wIn * dpi),
    heightPx: Math.round(hIn * dpi),
    padTopPx: Math.round(Math.max(0, ps.marginTop) * dpi),
    padRightPx: Math.round(Math.max(0, ps.marginRight) * dpi),
    padBottomPx: Math.round(Math.max(0, ps.marginBottom) * dpi),
    padLeftPx: Math.round(Math.max(0, ps.marginLeft) * dpi),
    contentWidthIn: Math.max(1, wIn - ps.marginLeft - ps.marginRight),
    cssSize: ps.orientation === "landscape" ? `${base.label.startsWith("A4") ? "297mm 210mm" : `${hIn}in ${wIn}in`}` : base.cssSize,
  };
}

function pageSheetStyle(ps: PageSetup): CSSProperties {
  const d = pageSetupDimensions(ps);
  return {
    "--page-width": `${d.widthPx}px`,
    "--page-min-height": `${d.heightPx}px`,
    "--page-pad-top": `${d.padTopPx}px`,
    "--page-pad-right": `${d.padRightPx}px`,
    "--page-pad-bottom": `${d.padBottomPx}px`,
    "--page-pad-left": `${d.padLeftPx}px`,
  } as CSSProperties;
}

// ── Color / CSS normalization helpers ──

function cssColorToHex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (!v || v === "transparent" || v === "inherit" || v === "initial" || v === "currentcolor") return null;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(v);
  if (rgb) {
    if (rgb[4] !== undefined) {
      const a = rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
      if (a <= 0.01) return null;
    }
    const hex = (n: string) => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, "0");
    return `#${hex(rgb[1])}${hex(rgb[2])}${hex(rgb[3])}`;
  }
  return null;
}

function normalizeFontSize(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  const pt = /^(\d+(?:\.\d+)?)pt$/.exec(v);
  if (pt) {
    const n = parseFloat(pt[1]);
    return n >= 4 && n <= 144 ? `${Number(n.toFixed(1))}pt` : null;
  }
  const px = /^(\d+(?:\.\d+)?)px$/.exec(v);
  if (px) {
    const n = parseFloat(px[1]) * 0.75;
    const rounded = Math.round(n * 2) / 2;
    return rounded >= 4 && rounded <= 144 ? `${rounded}pt` : null;
  }
  return null;
}

function normalizeFontFamily(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (!cleaned || cleaned.length > 80 || /[;{}]|url\(|expression\(/i.test(cleaned)) return null;
  // Use first family if comma-separated fallback list was pasted, stripping quotes cleanly.
  const first = cleaned.split(",")[0].trim().replace(/^["']|["']$/g, "").trim();
  if (!first || ["inherit", "initial", "unset"].includes(first.toLowerCase())) return null;
  return first;
}

function safeStyleValue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (!v || v.length > 120 || /[;{}<>]|url\(|expression\(/i.test(v)) return null;
  return v;
}

function safeImageSrc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (/^(https?:\/\/|blob:)/i.test(v)) return v;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,/i.test(v)) return v;
  return null;
}

function normalizeLinkUrl(raw: string): { href?: string; error?: string } {
  const v = raw.trim();
  if (!v) return {};
  if (/\s/.test(v)) return { error: "Links cannot contain spaces." };
  if (/^(https?:\/\/|mailto:)/i.test(v)) {
    try {
      if (/^mailto:/i.test(v)) {
        return v.length > 7 && v.includes("@") ? { href: v } : { error: "Enter a valid email address after mailto:." };
      }
      new URL(v);
      return { href: v };
    } catch {
      return { error: "Enter a valid URL (e.g. https://example.com)." };
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) {
    return { error: "Only http://, https://, and mailto: links are allowed." };
  }
  // Auto-prepend https:// for bare domains like github.com/user
  if (/^[^\s/]+\.[^\s/]+/i.test(v)) {
    try {
      const candidate = `https://${v}`;
      new URL(candidate);
      return { href: candidate };
    } catch {
      return { error: "Enter a valid web address." };
    }
  }
  return { error: "Enter a valid web address (e.g. https://example.com or github.com/user)." };
}

function parseLengthPt(raw: string | null | undefined): number {
  if (!raw) return 0;
  const s = raw.trim().toLowerCase();
  const m = /^(-?\d+(?:\.\d+)?)(pt|px|in|cm|mm|em|rem)?$/.exec(s);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  switch (m[2]) {
    case "px": return n * 0.75;
    case "in": return n * 72;
    case "cm": return n * 28.346;
    case "mm": return n * 2.8346;
    case "em":
    case "rem": return n * 11;
    default: return n;
  }
}

// ── Platform shortcut & floating anchor helpers ──

function shortcutHint(key: string, shift = false): string {
  if (modKey === "⌘") return `⌘${shift ? "⇧" : ""}${key}`;
  return `Ctrl+${shift ? "Shift+" : ""}${key}`;
}

type FloatingPos = { top: number; left: number; placement: "below" | "above" };

function clampFloatingPos(rect: DOMRect, width: number, height: number, gap = 6, margin = 8): FloatingPos {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const safeW = Math.min(width, Math.max(160, vw - margin * 2));
  const left = Math.max(margin, Math.min(rect.left, vw - safeW - margin));
  const below = rect.bottom + gap;
  if (below + height <= vh - margin) {
    return { top: below, left, placement: "below" };
  }
  const above = rect.top - gap - height;
  if (above >= margin) {
    return { top: above, left, placement: "above" };
  }
  return { top: Math.max(margin, Math.min(below, vh - height - margin)), left, placement: "below" };
}

function measureLinkAnchor(editor: Editor, range?: { from: number; to: number } | null): DOMRect | null {
  if (editor.isDestroyed) return null;
  const { view, state } = editor;
  const maxPos = state.doc.content.size;
  const from = Math.max(0, Math.min(maxPos, range?.from ?? state.selection.from));
  const to = Math.max(from, Math.min(maxPos, range?.to ?? state.selection.to));

  try {
    let caretCoords: { left: number; right: number; top: number; bottom: number } | null = null;
    try {
      caretCoords = view.coordsAtPos(from);
    } catch {
      caretCoords = null;
    }

    const dom = view.domAtPos(from);
    const baseEl = dom.node instanceof Element ? dom.node : dom.node.parentElement;
    let anchor = baseEl?.closest("a") as HTMLAnchorElement | null;
    if (!anchor && dom.node instanceof Element) {
      const child = dom.node.childNodes[dom.offset];
      const prev = dom.offset > 0 ? dom.node.childNodes[dom.offset - 1] : null;
      if (child instanceof Element) anchor = child.closest("a") ?? (child.querySelector("a") as HTMLAnchorElement | null);
      if (!anchor && prev instanceof Element) anchor = prev.closest("a");
    }

    if (anchor && view.dom.contains(anchor)) {
      const rects = Array.from(anchor.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
      if (rects.length === 1) return rects[0];
      if (rects.length > 1) {
        if (caretCoords) {
          const hit = rects.find(
            (r) =>
              caretCoords!.top <= r.bottom + 2 &&
              caretCoords!.bottom >= r.top - 2 &&
              caretCoords!.left <= r.right + 4 &&
              caretCoords!.left >= r.left - 4,
          );
          if (hit) return hit;
        }
        return rects[0];
      }
      return anchor.getBoundingClientRect();
    }

    if (caretCoords) {
      let endCoords = caretCoords;
      if (to > from) {
        try {
          endCoords = view.coordsAtPos(to);
        } catch {
          endCoords = caretCoords;
        }
      }
      const left = Math.min(caretCoords.left, endCoords.left);
      const top = Math.min(caretCoords.top, endCoords.top);
      const right = Math.max(caretCoords.right, endCoords.right);
      const bottom = Math.max(caretCoords.bottom, endCoords.bottom);
      return new DOMRect(left, top, Math.max(1, right - left), Math.max(16, bottom - top));
    }
  } catch {
    return null;
  }
  return null;
}

function measureActiveTable(editor: Editor): HTMLTableElement | null {
  if (editor.isDestroyed) return null;
  try {
    const { from } = editor.state.selection;
    const dom = editor.view.domAtPos(from);
    const el = dom.node instanceof Element ? dom.node : dom.node.parentElement;
    const table = el?.closest("table") as HTMLTableElement | null;
    return table && editor.view.dom.contains(table) ? table : null;
  } catch {
    return null;
  }
}

// ── Inline SVG Icons for Google Docs Toolbar ──

function ToolSvg({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const PRESET_FONTS = ["Inter", "Arial", "Calibri", "Georgia", "Garamond", "Times New Roman", "Cambria", "Courier New", "Geist"];
const PRESET_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];

const TEXT_COLOR_SWATCHES = [
  "#000000", "#202124", "#434343", "#666666", "#999999", "#b7b7b7", "#d9d9d9", "#ffffff",
  "#980000", "#cc0000", "#c5221f", "#e69138", "#b06000", "#bf9000", "#137333", "#0b57d0",
  "#1155cc", "#3c78d8", "#45818e", "#674ea7", "#7627bb", "#a64d79", "#38761d", "#073763",
];

const HIGHLIGHT_SWATCHES = [
  "#fff2a8", "#fef08a", "#fde68a", "#fed7aa", "#fecaca", "#fbcfe8", "#e9d5ff", "#ddd6fe",
  "#bfdbfe", "#bae6fd", "#a5f3fc", "#bbf7d0", "#d9f99d", "#e5e7eb", "#cbd5e1", "#f8fafc",
];

const LINE_SPACINGS: { label: string; value: string }[] = [
  { label: "Single (1.0)", value: "1" },
  { label: "1.15", value: "1.15" },
  { label: "1.5", value: "1.5" },
  { label: "Double (2.0)", value: "2" },
];

// ── Contexts & shared helpers ──

type AttachmentRender = (id: string, opts: { editable: boolean; selected: boolean; deleteNode: () => void }) => ReactNode;
const AttachmentContext = createContext<AttachmentRender | null>(null);
const ItemsContext = createContext<Item[]>([]);

/** Unique attachment or live sheet ids for Drive links and Word downloads. */
function embedIds(doc: JSONContent, kind?: DocxEmbed["type"]): string[] {
  const out = new Set<string>();
  const walk = (n: JSONContent) => {
    const matches = kind ? n.type === kind : n.type === "attachment" || n.type === "sheetEmbed";
    if (matches && typeof n.attrs?.id === "string" && n.attrs.id) out.add(n.attrs.id);
    n.content?.forEach(walk);
  };
  walk(doc);
  return [...out];
}

const sheetPreviewRows = 24;
const sheetPreviewCols = 8;

function sheetRows(rows: string[][]) {
  const rawRows = rows.filter((r) => r.some((c) => c.trim() !== ""));
  let cols = 1;
  for (const row of rawRows) {
    row.forEach((cell, i) => {
      if (cell.trim()) cols = Math.max(cols, i + 1);
    });
  }
  return rawRows.map((r) => r.slice(0, cols));
}

async function imagePreview(data: Uint8Array, mime: string) {
  const bitmap = await createImageBitmap(new Blob([data as BlobPart], { type: mime }));
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1120 / bitmap.width, 1520 / bitmap.height);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (png) return { png: new Uint8Array(await png.arrayBuffer()), width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

async function fileToImageDataUrl(file: File): Promise<string> {
  if (/svg/i.test(file.type) || /\.svg$/i.test(file.name)) {
    throw new Error("SVG images cannot be pasted directly. Convert to PNG or JPEG first.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Image exceeds the 5 MB inline limit.");
  }
  // Small images keep original data URL; larger ones are downscaled gently via canvas.
  if (file.size <= 1.2 * 1024 * 1024) {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read image.")));
      reader.onerror = () => reject(new Error("Could not read image."));
      reader.readAsDataURL(file);
    });
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / bitmap.width, 1600 / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not resize image.");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.88);
  } finally {
    bitmap.close();
  }
}

async function downloadWord(name: string, doc: JSONContent, source: { items: Item[] } | { attachments?: Record<string, SharedAttachment> }) {
  const embeds = new Map<string, DocxEmbed>();
  const attachments = "attachments" in source ? source.attachments : undefined;
  for (const id of embedIds(doc, "attachment")) {
    const item = "items" in source ? source.items.find((i) => i.id === id && isFile(i) && !i.data.driveTrash) : undefined;
    const shared = attachments && Object.hasOwn(attachments, id) ? attachments[id] : undefined;
    const file = shared ?? item?.data;
    if (!file?.name) continue;
    const embed: DocxEmbed = { type: "attachment", name: file.name };
    embeds.set(id, embed);
    const mime = file.mime ?? "";
    if (fileKind(mime, file.name) !== "image") continue;
    try {
      if (item) embed.image = await imagePreview(await bytes(item), mime);
      else if (shared) embed.image = await imagePreview(base64ToBytes(shared.data), mime);
    } catch {
      // Keep the filename even when the file cannot be read or decoded.
    }
  }
  if ("items" in source) {
    for (const id of embedIds(doc, "sheetEmbed")) {
      const data = source.items.find((i) => i.id === id)?.data;
      if (data?.type !== "sheets" || data.driveTrash) continue;
      const embed: DocxEmbed = { type: "sheetEmbed", name: data.name };
      embeds.set(id, embed);
      if (!data.ironcalc && !data.tabs?.length) continue;
      try {
        const { workbookPreview } = await import("./workbook");
        const preview = await workbookPreview({ ironcalc: data.ironcalc, tabs: data.tabs }, sheetPreviewRows, sheetPreviewCols);
        embed.rows = sheetRows(preview.rows);
      } catch {
        // Leave a named placeholder if the workbook is unavailable.
      }
    }
  }
  download(name + ".docx", docxBlob(name, doc, embeds));
  foldDocument();
}

// ── Custom TipTap Nodes & Marks matching document-import.ts & docx.ts schema contract ──

function AttachmentView({ node, selected, deleteNode, editor }: ReactNodeViewProps) {
  const render = useContext(AttachmentContext);
  const id = String(node.attrs.id ?? "");
  return (
    <NodeViewWrapper className={`doc-attach-node${selected ? " is-selected" : ""}`} data-attachment-id={id}>
      {render ? (
        render(id, { editable: editor.isEditable, selected, deleteNode })
      ) : (
        <div className="doc-attach doc-attach--missing">Attachment unavailable</div>
      )}
    </NodeViewWrapper>
  );
}

/** A file kept inline in the document body, at the cursor, like a Google Docs smart chip or image. */
export const AttachmentBlock = Node.create({
  name: "attachment",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({ id: { default: "" } }),
  parseHTML: () => [
    {
      tag: "div[data-attachment-id]",
      getAttrs: (el) => ({ id: (el as HTMLElement).dataset.attachmentId ?? "" }),
    },
  ],
  renderHTML: ({ node }) => ["div", { "data-attachment-id": node.attrs.id }],
  addNodeView: () => ReactNodeViewRenderer(AttachmentView),
  markdownTokenName: "attachment",
  markdownTokenizer: {
    name: "attachment",
    level: "block",
    start: (src: string) => src.indexOf("::attachment["),
    tokenize: (src: string) => {
      const m = /^::attachment\[([0-9a-fA-F-]{36})\][ \t]*(?:\n|$)/.exec(src);
      return m ? ({ type: "attachment", raw: m[0], id: m[1] } as never) : undefined;
    },
  },
  parseMarkdown: (token) => ({ type: "attachment", attrs: { id: String((token as { id?: string }).id ?? "") } }),
  renderMarkdown: (node: { attrs?: { id?: string } }) => `::attachment[${node.attrs?.id ?? ""}]\n`,
});

/** Inline right-aligned tab stop node used by imported Word/Google Docs split lines (e.g. role + date). */
export const TabStop = Node.create({
  name: "tabStop",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes: () => ({
    align: {
      default: "right",
      parseHTML: (el: HTMLElement) => el.dataset.tabStop || "right",
      renderHTML: (attrs: { align?: string }) => ({ "data-tab-stop": attrs.align || "right" }),
    },
  }),
  parseHTML: () => [{ tag: "span[data-tab-stop]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", { ...HTMLAttributes, class: "doc-tab-stop" }],
  renderText: () => "\t",
});

/** Visual page break block node (`Mod+Enter`, Insert -> Page break, `/pagebreak`). */
export const PageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  parseHTML: () => [{ tag: "div[data-page-break]" }],
  renderHTML: () => ["div", { "data-page-break": "true", class: "doc-page-break", contenteditable: "false" }, ["span", "Page break"]],
  addKeyboardShortcuts() {
    return {
      "Mod-Enter": () => this.editor.chain().focus().insertContent([{ type: "pageBreak" }, { type: "paragraph" }]).run(),
    };
  },
});

function DocImageView({ node, selected, updateAttributes, deleteNode, editor }: ReactNodeViewProps) {
  const src = safeImageSrc(typeof node.attrs.src === "string" ? node.attrs.src : null);
  const alt = typeof node.attrs.alt === "string" ? node.attrs.alt : "";
  const rawW = node.attrs.width;
  const width =
    typeof rawW === "number" && Number.isFinite(rawW) && rawW > 0
      ? `${Math.round(rawW)}px`
      : typeof rawW === "string" && rawW
        ? rawW
        : "auto";
  const align = (node.attrs.align === "center" || node.attrs.align === "right" ? node.attrs.align : "left") as "left" | "center" | "right";
  const [editingAlt, setEditingAlt] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);

  function startDragResize(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const frame = frameRef.current;
    const container = frame?.closest(".page-body") as HTMLElement | null;
    if (!frame || !container) return;
    const startX = e.clientX;
    const startW = frame.getBoundingClientRect().width;
    const maxW = Math.max(120, container.clientWidth);
    const onMove = (ev: MouseEvent) => {
      const nextPx = Math.max(60, Math.min(maxW, startW + (ev.clientX - startX)));
      const pct = Math.max(10, Math.min(100, Math.round((nextPx / maxW) * 100)));
      updateAttributes({ width: `${pct}%` });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  return (
    <NodeViewWrapper className={`doc-image-node${selected ? " is-selected" : ""}`} data-doc-image="" data-align={align}>
      <div className="doc-image-frame" ref={frameRef} style={{ width: width === "auto" ? undefined : width, maxWidth: "100%" }}>
        {src ? <img src={src} alt={alt} style={{ width: width === "auto" ? "auto" : "100%", maxWidth: "100%", height: "auto" }} draggable={false} /> : <div className="doc-attach doc-attach--missing">Image unavailable</div>}
        {selected && editor.isEditable && (
          <div className="doc-image-resize" role="separator" aria-label="Drag to resize image" onMouseDown={startDragResize} />
        )}
      </div>
      {selected && editor.isEditable && (
        <div className="doc-image-controls" contentEditable={false} onMouseDown={(e) => e.stopPropagation()}>
          {(["25%", "50%", "75%", "100%"] as const).map((pct) => (
            <button key={pct} type="button" aria-pressed={width === pct} onClick={() => updateAttributes({ width: pct })}>
              {pct === "25%" ? "S" : pct === "50%" ? "M" : pct === "75%" ? "L" : "Full"} ({pct})
            </button>
          ))}
          <span className="doc-img-sep" />
          {(["left", "center", "right"] as const).map((a) => (
            <button key={a} type="button" aria-pressed={align === a} onClick={() => updateAttributes({ align: a })}>
              {a[0].toUpperCase() + a.slice(1)}
            </button>
          ))}
          <span className="doc-img-sep" />
          {editingAlt ? (
            <input
              autoFocus
              aria-label="Image alt text"
              placeholder="Alt text…"
              value={alt}
              onChange={(e) => updateAttributes({ alt: e.target.value })}
              onBlur={() => setEditingAlt(false)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") {
                  e.preventDefault();
                  setEditingAlt(false);
                }
              }}
            />
          ) : (
            <button type="button" onClick={() => setEditingAlt(true)}>
              Alt
            </button>
          )}
          <button type="button" onClick={deleteNode}>
            Remove
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}

/** Inline/block document image node with resize controls, alignment, and alt text editing. */
export const DocImage = Node.create({
  name: "docImage",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({
    src: { default: "" },
    alt: { default: "" },
    width: { default: null },
    align: { default: "left" },
  }),
  parseHTML: () => [
    {
      tag: "figure[data-doc-image]",
      getAttrs: (el) => {
        const fig = el as HTMLElement;
        const img = fig.querySelector("img");
        const src = safeImageSrc(img?.getAttribute("src"));
        if (!src) return false;
        return {
          src,
          alt: img?.getAttribute("alt") ?? "",
          width: safeStyleValue(img?.style.width) ?? null,
          align: fig.dataset.align === "center" || fig.dataset.align === "right" ? fig.dataset.align : "left",
        };
      },
    },
    {
      tag: "img[src]",
      getAttrs: (el) => {
        const img = el as HTMLImageElement;
        const src = safeImageSrc(img.getAttribute("src"));
        if (!src) return false;
        return {
          src,
          alt: img.getAttribute("alt") ?? "",
          width: safeStyleValue(img.style.width || (img.getAttribute("width") ? `${img.getAttribute("width")}px` : null)) ?? null,
          align: "left",
        };
      },
    },
  ],
  renderHTML: ({ node }) => {
    const src = safeImageSrc(node.attrs.src) ?? "";
    const align = node.attrs.align === "center" || node.attrs.align === "right" ? node.attrs.align : "left";
    const width = safeStyleValue(node.attrs.width);
    return [
      "figure",
      { "data-doc-image": "", class: "doc-image-node", "data-align": align },
      ["img", { src, alt: node.attrs.alt ?? "", ...(width ? { style: `width:${width}` } : {}) }],
    ];
  },
  addNodeView: () => ReactNodeViewRenderer(DocImageView),
});

/** Extended text formatting mark preserving fonts, decimal font sizes, colors, highlights, and text-transform. */
type DocTextFormatKey = "fontFamily" | "fontSize" | "color" | "backgroundColor" | "textTransform";
type DocTextFormatAttrs = Partial<Record<DocTextFormatKey, string | null>>;

function extractFormatFromElement(el: HTMLElement): DocTextFormatAttrs {
  const out: DocTextFormatAttrs = {};
  const family = normalizeFontFamily(el.style.fontFamily);
  if (family) out.fontFamily = family;
  const size = normalizeFontSize(el.style.fontSize);
  if (size) out.fontSize = size;
  const color = cssColorToHex(el.style.color);
  if (color) out.color = color;
  const bg = cssColorToHex(el.style.backgroundColor);
  if (bg) out.backgroundColor = bg;
  const tf = (el.style.textTransform || "").trim().toLowerCase();
  const fv = (el.style.fontVariant || "").trim().toLowerCase();
  if (tf === "uppercase" || tf === "lowercase" || tf === "capitalize") out.textTransform = tf;
  else if (fv.includes("small-caps")) out.textTransform = "small-caps";
  return out;
}

const FONT_FALLBACKS: Record<string, string> = {
  "eb garamond": '"EB Garamond", Garamond, "Apple Garamond", Baskerville, Georgia, serif',
  garamond: 'Garamond, "EB Garamond", "Apple Garamond", Baskerville, Georgia, serif',
  calibri: 'Calibri, "Carlito", "Helvetica Neue", Arial, sans-serif',
  cambria: 'Cambria, "Caladea", Georgia, serif',
  roboto: 'Roboto, "Helvetica Neue", Arial, sans-serif',
  lato: 'Lato, "Helvetica Neue", Arial, sans-serif',
  inter: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
};

function fontCssValue(family: string): string {
  const key = family.split(",")[0]?.trim().toLowerCase() ?? "";
  return FONT_FALLBACKS[key] ?? (family.includes(" ") && !family.includes(",") ? `"${family}"` : family);
}

const DocTextFormat = Mark.create({
  name: "docTextFormat",
  addAttributes() {
    return {
      fontFamily: {
        default: null,
        parseHTML: (el: HTMLElement) => normalizeFontFamily(el.style.fontFamily),
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = normalizeFontFamily(attrs.fontFamily);
          return v ? { style: `font-family:${fontCssValue(v)}` } : {};
        },
      },
      fontSize: {
        default: null,
        parseHTML: (el: HTMLElement) => normalizeFontSize(el.style.fontSize),
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = normalizeFontSize(attrs.fontSize);
          return v ? { style: `font-size:${v}` } : {};
        },
      },
      color: {
        default: null,
        parseHTML: (el: HTMLElement) => cssColorToHex(el.style.color),
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = cssColorToHex(attrs.color);
          if (!v) return {};
          const r = parseInt(v.slice(1, 3), 16);
          const g = parseInt(v.slice(3, 5), 16);
          const b = parseInt(v.slice(5, 7), 16);
          const darkInk = r * 0.299 + g * 0.587 + b * 0.114 < 110;
          return darkInk ? { style: `color:${v}`, "data-doc-dark-ink": "true" } : { style: `color:${v}` };
        },
      },
      backgroundColor: {
        default: null,
        parseHTML: (el: HTMLElement) => cssColorToHex(el.style.backgroundColor),
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = cssColorToHex(attrs.backgroundColor);
          return v ? { style: `background-color:${v}` } : {};
        },
      },
      textTransform: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const tf = (el.style.textTransform || "").trim().toLowerCase();
          if (tf === "uppercase" || tf === "lowercase" || tf === "capitalize") return tf;
          if ((el.style.fontVariant || "").toLowerCase().includes("small-caps")) return "small-caps";
          return null;
        },
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = attrs.textTransform;
          if (v === "small-caps") return { style: "font-variant:small-caps" };
          if (v === "uppercase" || v === "lowercase" || v === "capitalize") return { style: `text-transform:${v}` };
          return {};
        },
      },
    };
  },
  parseHTML() {
    return [
      { tag: "span[data-doc-format]" },
      {
        tag: "mark",
        getAttrs: (el) => {
          const extracted = extractFormatFromElement(el as HTMLElement);
          return { ...extracted, backgroundColor: extracted.backgroundColor ?? "#fef08a" };
        },
      },
      {
        tag: "span[style]",
        getAttrs: (el) => {
          const extracted = extractFormatFromElement(el as HTMLElement);
          return Object.keys(extracted).length ? extracted : false;
        },
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { ...HTMLAttributes, "data-doc-format": "" }, 0];
  },
});

/** Superscript (`Mod+.`) & Subscript (`Mod+,`) marks. */
const Superscript = Mark.create({
  name: "superscript",
  excludes: "subscript",
  parseHTML: () => [
    { tag: "sup" },
    { style: "vertical-align", getAttrs: (v) => (v === "super" ? {} : false) },
  ],
  renderHTML: () => ["sup", 0],
  addKeyboardShortcuts() {
    return {
      "Mod-.": () => this.editor.commands.toggleMark(this.name),
    };
  },
});

const Subscript = Mark.create({
  name: "subscript",
  excludes: "superscript",
  parseHTML: () => [
    { tag: "sub" },
    { style: "vertical-align", getAttrs: (v) => (v === "sub" ? {} : false) },
  ],
  renderHTML: () => ["sub", 0],
  addKeyboardShortcuts() {
    return {
      "Mod-,": () => this.editor.commands.toggleMark(this.name),
    };
  },
});

/** Paragraph & heading layout attributes matching document-import.ts schema contract. */
const DocParagraphStyle = Extension.create({
  name: "docParagraphStyle",
  addGlobalAttributes() {
    const cssAttr = (attrName: string, cssProp: string) => ({
      default: null,
      parseHTML: (el: HTMLElement) => {
        const val = el.style.getPropertyValue(cssProp);
        if (!val) return null;
        if (cssProp === "background-color") return cssColorToHex(val);
        return safeStyleValue(val);
      },
      renderHTML: (attrs: Record<string, unknown>) => {
        const raw = typeof attrs[attrName] === "string" ? attrs[attrName] : null;
        if (!raw) return {};
        const val = cssProp === "background-color" ? cssColorToHex(raw) ?? safeStyleValue(raw) : safeStyleValue(raw);
        return val ? { style: `${cssProp}:${val}` } : {};
      },
    });
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (el: HTMLElement) => {
              const v = el.style.textAlign;
              return ["left", "center", "right", "justify"].includes(v) ? v : null;
            },
            renderHTML: (attrs: { textAlign?: string | null }) =>
              attrs.textAlign && ["left", "center", "right", "justify"].includes(attrs.textAlign)
                ? { style: `text-align:${attrs.textAlign}` }
                : {},
          },
          lineHeight: cssAttr("lineHeight", "line-height"),
          spaceBefore: cssAttr("spaceBefore", "margin-top"),
          spaceAfter: cssAttr("spaceAfter", "margin-bottom"),
          indentLeft: cssAttr("indentLeft", "margin-left"),
          indentRight: cssAttr("indentRight", "margin-right"),
          firstLineIndent: cssAttr("firstLineIndent", "text-indent"),
          borderBottom: cssAttr("borderBottom", "border-bottom"),
          borderTop: cssAttr("borderTop", "border-top"),
          backgroundColor: cssAttr("backgroundColor", "background-color"),
          tabSplit: {
            default: false,
            parseHTML: (el: HTMLElement) => el.getAttribute("data-tab-split") === "true",
            renderHTML: (attrs: { tabSplit?: boolean }) => (attrs.tabSplit ? { "data-tab-split": "true" } : {}),
          },
        },
      },
    ];
  },
});

/** Upgraded Table, TableCell, and TableHeader supporting borderless layouts & per-cell styling. */
function cellStyleAttributes() {
  const styleAttr = (key: string, cssProp: string, isColor = false) => ({
    default: null,
    parseHTML: (el: HTMLElement) => {
      const val = el.style.getPropertyValue(cssProp);
      if (!val) return null;
      return isColor ? cssColorToHex(val) : safeStyleValue(val);
    },
    renderHTML: (attrs: Record<string, unknown>) => {
      const raw = typeof attrs[key] === "string" ? attrs[key] : null;
      if (!raw) return {};
      const val = isColor ? cssColorToHex(raw) ?? safeStyleValue(raw) : safeStyleValue(raw);
      return val ? { style: `${cssProp}:${val}` } : {};
    },
  });
  return {
    backgroundColor: styleAttr("backgroundColor", "background-color", true),
    verticalAlign: styleAttr("verticalAlign", "vertical-align"),
    borderTop: styleAttr("borderTop", "border-top"),
    borderRight: styleAttr("borderRight", "border-right"),
    borderBottom: styleAttr("borderBottom", "border-bottom"),
    borderLeft: styleAttr("borderLeft", "border-left"),
  };
}

const DocTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      borderStyle: {
        default: "default",
        parseHTML: (el: HTMLElement) => (el.getAttribute("data-border-style") === "none" ? "none" : "default"),
        renderHTML: (attrs: { borderStyle?: string }) => (attrs.borderStyle === "none" ? { "data-border-style": "none" } : {}),
      },
    };
  },
});

const DocTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...cellStyleAttributes(),
    };
  },
});

const DocTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...cellStyleAttributes(),
    };
  },
});

/** Update only the specified DocTextFormat keys on every text node in selection without clobbering mixed attrs. */
function updateTextFormat(editor: Editor, patch: DocTextFormatAttrs) {
  const type = editor.schema.marks.docTextFormat;
  if (!type) return;
  const { state, view } = editor;
  const { selection } = state;

  const mergeAttrs = (existing: DocTextFormatAttrs | undefined): DocTextFormatAttrs | null => {
    const next: DocTextFormatAttrs = { ...(existing ?? {}) };
    for (const [k, v] of Object.entries(patch) as [DocTextFormatKey, string | null | undefined][]) {
      if (v === null || v === undefined || v === "") delete next[k];
      else next[k] = v;
    }
    // Strip any null/empty leftovers
    for (const k of Object.keys(next) as DocTextFormatKey[]) {
      if (!next[k]) delete next[k];
    }
    return Object.keys(next).length ? next : null;
  };

  if (selection.empty) {
    const activeMarks = state.storedMarks ?? selection.$from.marks();
    const existingMark = activeMarks.find((m) => m.type === type);
    const merged = mergeAttrs(existingMark?.attrs as DocTextFormatAttrs | undefined);
    const nextMarks = activeMarks.filter((m) => m.type !== type);
    if (merged) nextMarks.push(type.create(merged));
    view.dispatch(state.tr.setStoredMarks(nextMarks));
    view.focus();
    return;
  }

  const tr = state.tr;
  const { from, to } = selection;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return;
    const start = Math.max(pos, from);
    const end = Math.min(pos + node.nodeSize, to);
    if (start >= end) return;
    const existingMark = node.marks.find((m) => m.type === type);
    const merged = mergeAttrs(existingMark?.attrs as DocTextFormatAttrs | undefined);
    if (existingMark) tr.removeMark(start, end, type);
    if (merged) tr.addMark(start, end, type.create(merged));
  });
  if (tr.steps.length) {
    view.dispatch(tr);
  }
  view.focus();
}

// ── Live spreadsheet table embedded in a document: ::sheet[id] ──

function EmbedTable({ rows }: { rows: string[][] }) {
  const head = rows[0] ?? [];
  const body = rows.slice(1);
  const cols = Math.max(head.length, ...body.map((r) => r.length), 1);
  return (
    <div className="embed-table-wrap" tabIndex={0} role="region" aria-label="Spreadsheet table, scrolls sideways">
      <table className="embed-table">
        <thead>
          <tr>
            {Array.from({ length: cols }, (_, i) => (
              <th key={i} scope="col">
                {head[i] ?? ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((r, ri) => (
            <tr key={ri}>
              {Array.from({ length: cols }, (_, ci) =>
                ci === 0 ? (
                  <th key={ci} scope="row">
                    {r[0] ?? ""}
                  </th>
                ) : (
                  <td key={ci}>{r[ci] ?? ""}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EmbedCards({ rows }: { rows: string[][] }) {
  const head = rows[0] ?? [];
  const body = rows.slice(1).filter((r) => r.some((c) => c !== ""));
  return (
    <div className="embed-cards">
      {body.map((r, ri) => (
        <article key={ri} className="embed-card">
          <b>{r[0] || `Row ${ri + 1}`}</b>
          <dl>
            {head.slice(1).map((h, i) =>
              r[i + 1] !== undefined && r[i + 1] !== "" ? (
                <div key={i}>
                  <dt>{h || `Column ${i + 2}`}</dt>
                  <dd>{r[i + 1]}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </article>
      ))}
    </div>
  );
}

function SheetEmbedView({ node, deleteNode, editor }: NodeViewProps) {
  const items = useContext(ItemsContext);
  const id = String(node.attrs.id ?? "");
  const item = items.find((i) => i.id === id);
  const preview = useSheetPreview(item?.data, item?.version, sheetPreviewRows, sheetPreviewCols);
  const live = editor.isEditable;
  const phone = usePhone();
  const [mode, setMode] = useState<"table" | "cards">(phone ? "cards" : "table");
  const [full, setFull] = useState(false);
  const [scrollHint, setScrollHint] = useState(false);
  useEffect(() => {
    if (mode === "table" && preview) setScrollHint(phone);
  }, [mode, preview, phone]);
  const ready = preview && item && !item.data.driveTrash;
  const rows = preview ? sheetRows(preview.rows) : [];
  const shownRows = Math.min(rows.length, 7);
  return (
    <NodeViewWrapper className="doc-sheet-embed" data-sheet-embed={id}>
      <figure contentEditable={false}>
        <figcaption>
          <AppGlyph id="sheets" size={14} />
          <span className="min-w-0 flex-1 truncate font-medium">{item ? item.data.name : live ? "Spreadsheet unavailable" : "Live spreadsheet table"}</span>
          <span className="doc-embed-kind font-mono text-[10.5px] text-muted">Live table</span>
          {ready && (
            <span className="doc-embed-toggle" role="group" aria-label="Table view">
              <button type="button" aria-pressed={mode === "table"} onMouseDown={(e) => e.stopPropagation()} onClick={() => setMode("table")}>
                Table
              </button>
              <button type="button" aria-pressed={mode === "cards"} onMouseDown={(e) => e.stopPropagation()} onClick={() => setMode("cards")}>
                Cards
              </button>
            </span>
          )}
          {ready && (
            <button type="button" className="doc-embed-btn doc-embed-expand" onMouseDown={(e) => e.stopPropagation()} onClick={() => setFull(true)} aria-label={`Expand ${item.data.name} full screen`} title="Expand full screen">
              ⤢ Expand
            </button>
          )}
          {live && (
            <button type="button" className="doc-embed-btn" onMouseDown={(e) => e.stopPropagation()} onClick={deleteNode} aria-label="Remove live table">
              Remove
            </button>
          )}
        </figcaption>
        {ready ? (
          <div className="doc-sheet-embed-body">
            {mode === "table" ? (
              <>
                <EmbedTable rows={rows.slice(0, 7)} />
                {scrollHint && <p className="doc-embed-hint font-mono">Scroll sideways for more columns · complete values are kept</p>}
              </>
            ) : (
              <EmbedCards rows={rows.slice(0, 7)} />
            )}
            <p className="preview-note">
              First {shownRows} of {preview.totalRows} rows · complete values · updates when the spreadsheet changes
            </p>
          </div>
        ) : (
          <p className="preview-note p-3">
            {item ? "Opening spreadsheet preview…" : live ? "This spreadsheet was removed or isn't in this account." : "View-only snapshots don't include live spreadsheet tables yet. Open the original document to see it."}
          </p>
        )}
      </figure>
      {full && ready && (
        <Modal close={() => setFull(false)} label={`${item.data.name} live table`}>
          <div className="embed-full">
            <div className="embed-full-head">
              <div>
                <h2>{item.data.name}</h2>
                <p className="font-mono text-[11.5px] text-muted">
                  Live table from Sheets · {Math.min(rows.length, 24)} of {preview.totalRows} rows
                </p>
              </div>
              <span className="doc-embed-toggle" role="group" aria-label="Full screen view">
                <button type="button" aria-pressed={mode === "table"} onClick={() => setMode("table")}>
                  Table
                </button>
                <button type="button" aria-pressed={mode === "cards"} onClick={() => setMode("cards")}>
                  Cards
                </button>
              </span>
            </div>
            {mode === "table" ? <EmbedTable rows={rows.slice(0, 24)} /> : <EmbedCards rows={rows.slice(0, 24)} />}
          </div>
        </Modal>
      )}
    </NodeViewWrapper>
  );
}

export const SheetEmbed = Node.create({
  name: "sheetEmbed",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({ id: { default: "" } }),
  parseHTML: () => [{ tag: "div[data-sheet-embed]", getAttrs: (el) => ({ id: (el as HTMLElement).dataset.sheetEmbed ?? "" }) }],
  renderHTML: ({ node }) => ["div", { "data-sheet-embed": node.attrs.id }],
  addNodeView: () => ReactNodeViewRenderer(SheetEmbedView),
  markdownTokenName: "sheetEmbed",
  markdownTokenizer: {
    name: "sheetEmbed",
    level: "block",
    start: (src: string) => src.indexOf("::sheet["),
    tokenize: (src: string) => {
      const m = /^::sheet\[([0-9a-fA-F-]{36})\][ \t]*(?:\n|$)/.exec(src);
      return m ? ({ type: "sheetEmbed", raw: m[0], id: m[1] } as never) : undefined;
    },
  },
  parseMarkdown: (token) => ({ type: "sheetEmbed", attrs: { id: String((token as { id?: string }).id ?? "") } }),
  renderMarkdown: (node: { attrs?: { id?: string } }) => `::sheet[${node.attrs?.id ?? ""}]\n`,
});

// ── Slash commands for Docs ──

type DocCmd = { title: string; hint?: string; keywords: string; run: (e: Editor, r: Range) => void };

function docCommands(sheets: { id: string; name: string }[], pickImage?: () => void): DocCmd[] {
  const line = (e: Editor, r: Range) => e.chain().focus().deleteRange(r);
  return [
    { title: "Text", hint: "plain", keywords: "paragraph normal", run: (e, r) => line(e, r).setParagraph().run() },
    { title: "Heading 1", hint: "H1", keywords: "title large heading", run: (e, r) => line(e, r).setHeading({ level: 1 }).run() },
    { title: "Heading 2", hint: "H2", keywords: "subtitle heading", run: (e, r) => line(e, r).setHeading({ level: 2 }).run() },
    { title: "Heading 3", hint: "H3", keywords: "heading small", run: (e, r) => line(e, r).setHeading({ level: 3 }).run() },
    { title: "Heading 4", hint: "H4", keywords: "heading subheading", run: (e, r) => line(e, r).setHeading({ level: 4 }).run() },
    { title: "Checklist", hint: "[]", keywords: "checklist todo task checkbox", run: (e, r) => line(e, r).toggleTaskList().run() },
    { title: "Bulleted list", hint: "-", keywords: "unordered points ul", run: (e, r) => line(e, r).toggleBulletList().run() },
    { title: "Numbered list", hint: "1.", keywords: "ordered ol steps", run: (e, r) => line(e, r).toggleOrderedList().run() },
    { title: "Quote", hint: ">", keywords: "blockquote callout cite", run: (e, r) => line(e, r).toggleBlockquote().run() },
    { title: "Code block", hint: "```", keywords: "code pre snippet", run: (e, r) => line(e, r).toggleCodeBlock().run() },
    { title: "Divider", hint: "---", keywords: "rule hr line separator", run: (e, r) => line(e, r).setHorizontalRule().run() },
    { title: "Page break", hint: "⏎", keywords: "pagebreak page break new page", run: (e, r) => line(e, r).insertContent([{ type: "pageBreak" }, { type: "paragraph" }]).run() },
    { title: "Today's date", hint: "date", keywords: "today date now calendar", run: (e, r) => line(e, r).insertContent(docDate()).run() },
    { title: "Table", hint: "3×3", keywords: "grid rows columns table", run: (e, r) => line(e, r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    ...(pickImage ? [{ title: "Image", hint: "img", keywords: "image picture photo upload", run: (e: Editor, r: Range) => { line(e, r).run(); pickImage(); } }] : []),
    ...sheets.map(
      (s): DocCmd => ({
        title: `Live table: ${s.name}`,
        hint: "Sheets",
        keywords: "sheet spreadsheet embed budget linked",
        run: (e, r) => line(e, r).insertContent([{ type: "sheetEmbed", attrs: { id: s.id } }, { type: "paragraph" }]).run(),
      }),
    ),
  ];
}

function placePopup(el: HTMLElement, rect?: (() => DOMRect | null) | null) {
  const r = rect?.();
  if (!r) return;
  el.style.position = "fixed";
  el.style.zIndex = "60";
  const h = el.offsetHeight;
  const below = r.bottom + 6;
  el.style.top = `${below + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : below}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 276))}px`;
}

function docSlash(sheets: () => { id: string; name: string }[], pickImage?: () => void) {
  return Extension.create({
    name: "docSlash",
    addProseMirrorPlugins() {
      const options = sheets;
      return [
        Suggestion<DocCmd, DocCmd>({
          editor: this.editor,
          char: "/",
          allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
          items: ({ query }) => {
            const all = docCommands(options(), pickImage);
            const q = query.trim().toLowerCase();
            if (!q) return all.slice(0, 12);
            return all.filter((c) => c.title.toLowerCase().includes(q) || c.keywords.includes(q)).slice(0, 10);
          },
          command: ({ editor, range, props }) => props.run(editor, range),
          render: () => {
            let el: HTMLDivElement | null = null;
            let current: SuggestionProps<DocCmd, DocCmd> | null = null;
            let at = 0;
            const draw = () => {
              if (!el || !current) return;
              el.innerHTML = "";
              current.items.forEach((c, i) => {
                const b = document.createElement("button");
                b.type = "button";
                b.setAttribute("role", "option");
                b.setAttribute("aria-selected", String(i === at));
                b.className = i === at ? "on" : "";
                const label = document.createElement("span");
                label.textContent = c.title;
                b.append(label);
                if (c.hint) {
                  const hint = document.createElement("kbd");
                  hint.textContent = c.hint;
                  b.append(hint);
                }
                b.addEventListener("mousedown", (e) => e.preventDefault());
                b.addEventListener("click", () => current && current.command(c));
                el!.append(b);
              });
            };
            const close = () => {
              el?.remove();
              el = null;
              current = null;
            };
            return {
              onStart: (p) => {
                current = p;
                at = 0;
                el = document.createElement("div");
                el.className = "doc-slash";
                el.setAttribute("role", "listbox");
                el.setAttribute("aria-label", "Insert block");
                document.body.append(el);
                draw();
                requestAnimationFrame(() => el && placePopup(el, p.clientRect));
              },
              onUpdate: (p) => {
                current = p;
                at = 0;
                draw();
                requestAnimationFrame(() => el && placePopup(el, p.clientRect));
              },
              onKeyDown: (p: SuggestionKeyDownProps) => {
                if (!current || !el) return false;
                const n = current.items.length;
                if (!n) return p.event.key === "Escape" ? (close(), true) : false;
                if (p.event.key === "ArrowDown") return (at = (at + 1) % n), draw(), true;
                if (p.event.key === "ArrowUp") return (at = (at - 1 + n) % n), draw(), true;
                if (p.event.key === "Enter" || p.event.key === "Tab") return current.command(current.items[at]), true;
                if (p.event.key === "Escape") return close(), true;
                return false;
              },
              onExit: close,
            };
          },
        }),
      ];
    },
  });
}

function makeExtensions(sheets: () => { id: string; name: string }[], pickImage?: () => void) {
  return [
    StarterKit.configure({
      link: {
        openOnClick: false,
        HTMLAttributes: { class: "doc-inline-link", rel: "noopener noreferrer" },
      },
    }),
    DocTextFormat,
    Superscript,
    Subscript,
    DocParagraphStyle,
    TabStop,
    PageBreak,
    DocImage,
    TaskList,
    TaskItem.configure({ nested: true }),
    CodeBlockCopy,
    TableKit.configure({ table: false, tableCell: false, tableHeader: false }),
    DocTable.configure({ resizable: true }),
    DocTableCell,
    DocTableHeader,
    Markdown,
    AttachmentBlock,
    SheetEmbed,
    docSlash(sheets, pickImage),
    Placeholder.configure({ placeholder: "Start writing, or press / for blocks…" }),
  ];
}
const baseExtensions = makeExtensions(() => []);

export function markdown(data: Data) {
  return data.document ? new MarkdownManager({ extensions: baseExtensions }).serialize(data.document) : (data.body ?? "");
}

/** Document styles: instantly change typography, heading hierarchy, spacing and page layout. */
const DOC_STYLES: { id: string; label: string }[] = [
  { id: "minimal", label: "Minimal" },
  { id: "editorial", label: "Editorial" },
  { id: "academic", label: "Academic" },
  { id: "business", label: "Business" },
  { id: "typewriter", label: "Typewriter" },
  { id: "letter", label: "Personal letter" },
];

// ── Attachment views ──

function EditorAttachment({
  id,
  editable,
  deleteNode,
  items,
  onOpen,
}: {
  id: string;
  editable: boolean;
  deleteNode: () => void;
  items: Item[];
  onOpen?: (id: string) => void;
}) {
  const item = items.find((i) => i.id === id);
  const missing = !item || item.data.driveTrash;
  const name = item?.data.name || "Attachment";
  const mime = item?.data.mime || "";
  const isImage = !!item && isFile(item) && fileKind(mime, name) === "image";
  const image = useAttachmentImage(item && !missing && isImage ? item : undefined);

  const removeButton = editable ? (
    <button
      type="button"
      className="doc-attach__btn"
      aria-label={`Remove ${name}`}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        deleteNode();
      }}
    >
      Remove
    </button>
  ) : null;

  if (missing) {
    return (
      <div className="doc-attach doc-attach--missing">
        <span>This attachment is unavailable or in the Trash.</span>
        {removeButton}
      </div>
    );
  }

  if (isImage) {
    return (
      <figure className="doc-attach doc-attach--image">
        {image.url ? (
          <img src={image.url} alt={name} />
        ) : image.failed ? (
          <div className="doc-attach__loading doc-attach__failed">
            <AttachmentErrorNotice failure={image.failed} onRetry={image.retry} />
          </div>
        ) : (
          <div className="doc-attach__loading">Decrypting image…</div>
        )}
        <figcaption>
          <span className="doc-attach__name">{name}</span>
          <span className="doc-attach__actions">
            {onOpen && (
              <button
                type="button"
                className="doc-attach__btn"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpen(id);
                }}
              >
                Open
              </button>
            )}
            {removeButton}
          </span>
        </figcaption>
      </figure>
    );
  }

  return (
    <div className="doc-attach doc-attach--file">
      <span className="doc-attach__icon" aria-hidden>
        <AppGlyph id="drive" />
      </span>
      <span className="doc-attach__meta">
        <b>{name}</b>
        <small>
          {mime || "File"}
          {item.data.size ? ` · ${formatBytes(item.data.size)}` : ""}
        </small>
      </span>
      {onOpen && (
        <button
          type="button"
          className="doc-attach__btn"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpen(id);
          }}
        >
          Open
        </button>
      )}
      {removeButton}
    </div>
  );
}

function SharedAttachmentView({ attachment, id }: { attachment?: SharedAttachment; id: string }) {
  const [url, setUrl] = useState("");
  const mime = attachment?.mime || "";
  const name = attachment?.name || "Attachment";
  const isImage = !!attachment && fileKind(mime, name) === "image";

  useEffect(() => {
    if (!attachment) return;
    const blob = new Blob([base64ToBytes(attachment.data) as BlobPart], { type: mime || "application/octet-stream" });
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [attachment, mime]);

  if (!attachment) {
    return (
      <div className="doc-attach doc-attach--missing">
        <span>This attachment isn’t in the shared snapshot yet. Ask the owner to update the shared view.</span>
      </div>
    );
  }

  if (isImage) {
    return (
      <figure className="doc-attach doc-attach--image">
        {url ? <img src={url} alt={name} /> : <div className="doc-attach__loading">Opening image…</div>}
        <figcaption>
          <span className="doc-attach__name">{name}</span>
          <span className="doc-attach__actions">
            {url && (
              <a className="doc-attach__btn" href={url} download={name}>
                Download
              </a>
            )}
          </span>
        </figcaption>
      </figure>
    );
  }

  return (
    <div className="doc-attach doc-attach--file">
      <span className="doc-attach__icon" aria-hidden>
        <AppGlyph id="drive" />
      </span>
      <span className="doc-attach__meta">
        <b>{name}</b>
        <small>
          {mime || "File"} · {formatBytes(attachment.size)}
        </small>
      </span>
      {url && (
        <a className="doc-attach__btn" href={url} download={name}>
          Download
        </a>
      )}
      <span className="sr-only">{id}</span>
    </div>
  );
}

function Tool({ icon, label, onClick, active, disabled, dataLinkTrigger }: { icon: IconName; label: string; onClick: () => void; active?: boolean; disabled?: boolean; dataLinkTrigger?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      data-link-trigger={dataLinkTrigger ? "" : undefined}
    >
      <EditorGlyph name={icon} />
    </button>
  );
}

function PageSetupDialog({
  value,
  onApply,
  onClose,
}: {
  value: PageSetup;
  onApply: (next: PageSetup) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<PageSetup>(value);
  const setMarginAll = (v: number) => setDraft((d) => ({ ...d, marginTop: v, marginRight: v, marginBottom: v, marginLeft: v }));
  const clampMargin = (raw: string) => Math.max(0, Math.min(3, Math.round((parseFloat(raw) || 0) * 100) / 100));

  return (
    <Modal close={onClose} label="Page setup">
      <div className="doc-page-setup">
        <h2>Page setup</h2>
        <div className="doc-ps-group">
          <label htmlFor="doc-ps-paper">Paper size</label>
          <select
            id="doc-ps-paper"
            value={draft.paper}
            onChange={(e) => setDraft((d) => ({ ...d, paper: e.target.value as PageSetup["paper"] }))}
          >
            {(Object.entries(PAPER_SIZES_IN) as [PageSetup["paper"], (typeof PAPER_SIZES_IN)["letter"]][]).map(([id, p]) => (
              <option key={id} value={id}>{p.label}</option>
            ))}
          </select>
        </div>
        <div className="doc-ps-group">
          <span className="doc-ps-label">Orientation</span>
          <div className="doc-ps-row" role="group" aria-label="Orientation">
            {(["portrait", "landscape"] as const).map((o) => (
              <button key={o} type="button" aria-pressed={draft.orientation === o} onClick={() => setDraft((d) => ({ ...d, orientation: o }))}>
                {o === "portrait" ? "Portrait" : "Landscape"}
              </button>
            ))}
          </div>
        </div>
        <div className="doc-ps-group">
          <span className="doc-ps-label">Margins</span>
          <div className="doc-ps-row" role="group" aria-label="Margin presets">
            {MARGIN_PRESETS.map((p) => {
              const active = draft.marginTop === p.value && draft.marginRight === p.value && draft.marginBottom === p.value && draft.marginLeft === p.value;
              return (
                <button key={p.id} type="button" aria-pressed={active} onClick={() => setMarginAll(p.value)}>
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="doc-ps-margins">
            {(
              [
                ["Top", "marginTop"],
                ["Right", "marginRight"],
                ["Bottom", "marginBottom"],
                ["Left", "marginLeft"],
              ] as const
            ).map(([label, key]) => (
              <label key={key}>
                {label} (in)
                <input
                  type="number"
                  step="0.05"
                  min={0}
                  max={3}
                  value={draft[key]}
                  onChange={(e) => setDraft((d) => ({ ...d, [key]: clampMargin(e.target.value) }))}
                />
              </label>
            ))}
          </div>
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="solid" onClick={() => { onApply(draft); onClose(); }}>
            Apply
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ── Main Docs Editor ──

export function Docs({
  data,
  change,
  items = [],
  onOpenAttachment,
  insertRef,
  pageSetup: pageSetupProp,
  onPageSetup,
}: {
  data: Data;
  change: (data: Data) => void;
  items?: Item[];
  onOpenAttachment?: (id: string) => void;
  insertRef?: MutableRefObject<((id: string) => void) | null>;
  pageSetup?: PageSetup;
  onPageSetup?: (ps: PageSetup) => void;
}) {
  const phone = usePhone();
  const [outline, toggleOutline] = useState(false);
  const outlineTouched = useRef(false);
  const [link, setLink] = useState<string | null>(null);
  const [linkError, setLinkError] = useState("");
  const [linkPopDismissed, setLinkPopDismissed] = useState(false);
  const [linkPopPos, setLinkPopPos] = useState<FloatingPos | null>(null);
  const [tableBarPos, setTableBarPos] = useState<{ top: number; left: number; maxWidth: number } | null>(null);
  const [copiedHref, setCopiedHref] = useState<string | null>(null);
  const linkSelection = useRef<{ from: number; to: number } | null>(null);
  const linkWasActive = useRef(false);
  const copyTimer = useRef<number | null>(null);
  const deskRef = useRef<HTMLElement>(null);
  const linkPopRef = useRef<HTMLDivElement>(null);
  const tableBarRef = useRef<HTMLDivElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState("");
  const [importNotice, setImportNotice] = useState("");
  const [, refresh] = useState(0);
  const [menu, setMenu] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [panel, setPanel] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  const [sizeInput, setSizeInput] = useState("");
  const [goalEdit, setGoalEdit] = useState<string | null>(null);
  const [headingsCount, setHeadingsCount] = useState(0);
  const [words, setWords] = useState(0);
  const [selectedWords, setSelectedWords] = useState(0);
  const [characters, setCharacters] = useState(0);

  const initialPs = pageSetupProp ?? ((data as Data & { pageSetup?: PageSetup }).pageSetup) ?? DEFAULT_PAGE_SETUP;
  const [localPageSetup, setLocalPageSetup] = useState<PageSetup>(initialPs);
  const pageSetup = pageSetupProp ?? localPageSetup;

  const updatePageSetup = (next: PageSetup) => {
    setLocalPageSetup(next);
    if (onPageSetup) onPageSetup(next);
    else {
      const nextData = { ...(latest.current as Data & { pageSetup?: PageSetup }), pageSetup: next } as Data;
      latest.current = nextData;
      changeRef.current(nextData);
    }
  };

  const latest = useRef(data);
  latest.current = data;
  const changeRef = useRef(change);
  changeRef.current = change;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const sheetsRef = useRef<{ id: string; name: string }[]>([]);
  sheetsRef.current = items.filter((i) => i.data.type === "sheets" && !i.data.driveTrash).map((i) => ({ id: i.id, name: i.data.name }));

  const insertImageFileRef = useRef<(file: File) => void>(() => {});
  const extensions = useRef(makeExtensions(() => sheetsRef.current, () => imageInput.current?.click()));

  const editor = useEditor({
    extensions: extensions.current,
    content: data.document ?? data.body ?? "",
    contentType: data.document ? "json" : "markdown",
    editorProps: {
      attributes: { class: "page-body prose-placeholder", "aria-label": "Document body" },
      handleClick: (view, _pos, event) => {
        const anchor = (event.target as Element | null)?.closest("a");
        if (!anchor || !view.dom.contains(anchor)) return false;
        if (event.metaKey || event.ctrlKey) {
          const rawHref = anchor.getAttribute("href") ?? "";
          const parsed = normalizeLinkUrl(rawHref);
          if (parsed.href) {
            event.preventDefault();
            event.stopPropagation();
            window.open(parsed.href, "_blank", "noopener,noreferrer");
            return true;
          }
          return false;
        }
        setLinkPopDismissed(false);
        return false;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
        if (!files.length) return false;
        event.preventDefault();
        files.forEach((f) => insertImageFileRef.current(f));
        return true;
      },
      handleDrop: (_view, event, _slice, moved) => {
        if (moved) return false;
        const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type.startsWith("image/"));
        if (!files.length) return false;
        event.preventDefault();
        files.forEach((f) => insertImageFileRef.current(f));
        return true;
      },
    },
    onUpdate: ({ editor, transaction }) => {
      // Animate newly inserted blocks after ProseMirror has rendered them.
      if (document.documentElement.dataset.motion !== "reduced") {
        const blocks = new Set<number>();
        transaction.mapping.maps.forEach((map, index) => {
          map.forEach((_oldStart, _oldEnd, start, end) => {
            if (start === end || blocks.size >= 4) return;
            const later = transaction.mapping.slice(index + 1);
            const from = later.map(start, 1);
            const to = later.map(end, -1);
            if (to <= from) return;
            transaction.doc.nodesBetween(from, to, (node, pos) => {
              if (pos < from) return;
              if (["table", "docImage", "sheetEmbed", "pageBreak"].includes(node.type.name) && blocks.size < 4) {
                blocks.add(pos);
                return false;
              }
            });
          });
        });
        if (blocks.size) requestAnimationFrame(() => {
          if (editor.isDestroyed || editor.state.doc !== transaction.doc) return;
          for (const pos of blocks) {
            const node = editor.view.nodeDOM(pos);
            if (node instanceof Element) motionElement(node, "insert");
          }
        });
      }
      const doc = editor.getJSON();
      const ids = embedIds(doc);
      changeRef.current({
        ...latest.current,
        body: undefined,
        document: doc,
        links: ids.length ? ids : undefined,
      });
    },
  });

  insertImageFileRef.current = (file: File) => {
    void fileToImageDataUrl(file)
      .then((src) => {
        if (editor && !editor.isDestroyed) {
          editor.chain().focus().insertContent([{ type: "docImage", attrs: { src, alt: file.name.replace(/\.[^.]+$/, ""), width: "75%", align: "left" } }, { type: "paragraph" }]).run();
        }
      })
      .catch((err) => setImportError(err instanceof Error ? err.message : "Could not insert image."));
  };

  // Old docs kept attachments only in `links`. Move those into the document body once, in place.
  useEffect(() => {
    if (!editor) return;
    const existing = new Set(embedIds(editor.getJSON()));
    const missing = (latest.current.links ?? []).filter((id) => !existing.has(id));
    if (!missing.length) return;
    const content = missing.flatMap((id) => [{ type: "attachment", attrs: { id } }, { type: "paragraph" }]);
    editor.chain().focus("end").insertContent(content).run();
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const textOptions = { blockSeparator: "\n", textSerializers: getTextSerializersFromSchema(editor.schema) };
    let countedDoc: typeof editor.state.doc | undefined;
    let totalCharacters = 0;
    let prevFrom = editor.state.selection.from;
    let prevTo = editor.state.selection.to;
    const update = () => {
      refresh((n) => n + 1);
      const { doc, selection } = editor.state;
      if (selection.from !== prevFrom || selection.to !== prevTo) {
        prevFrom = selection.from;
        prevTo = selection.to;
        setLinkPopDismissed(false);
      }
      if (doc !== countedDoc) {
        countedDoc = doc;
        const text = editor.getText(textOptions);
        setWords(countWords(text));
        totalCharacters = countCharacters(text);
        let n = 0;
        doc.descendants((node) => {
          if (node.type.name === "heading" && node.attrs.level <= 4 && node.textContent.trim().length > 0) n++;
        });
        setHeadingsCount(n);
      }
      const selected = selection.empty ? "" : getTextBetween(doc, selection, textOptions);
      setSelectedWords(countWords(selected));
      setCharacters(selection.empty ? totalCharacters : countCharacters(selected));
    };
    update();
    editor.on("transaction", update);
    return () => {
      editor.off("transaction", update);
    };
  }, [editor]);

  // Keep font size input synced with current selection when not actively typing in it.
  const currentFontSizeAttr = editor ? (editor.getAttributes("docTextFormat") as DocTextFormatAttrs).fontSize ?? "" : "";
  useEffect(() => {
    if (document.activeElement?.getAttribute("aria-label") === "Font size") return;
    setSizeInput(currentFontSizeAttr ? currentFontSizeAttr.replace(/pt$/i, "") : "");
  }, [currentFontSizeAttr]);

  // Outline: only shown when the document has enough sections to justify it, and always closed on phones.
  useEffect(() => {
    if (outlineTouched.current) return;
    if (phone) toggleOutline(false);
    else toggleOutline(headingsCount >= 2);
  }, [phone, headingsCount]);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const currentLinkHrefForEffects = editor && editor.isActive("link") ? (editor.getAttributes("link").href as string | undefined) : undefined;
  const linkViewVisible = link === null && Boolean(currentLinkHrefForEffects) && !linkPopDismissed && !finding;
  const linkCardVisible = (link !== null || linkViewVisible) && !finding;
  const tableBarVisible = !focus && Boolean(editor?.isActive("table"));

  useEffect(() => {
    setCopiedHref(null);
  }, [currentLinkHrefForEffects]);

  const updateLinkPopPos = useCallback(() => {
    if (!editor || !linkCardVisible) {
      setLinkPopPos(null);
      return;
    }
    const anchorRect = measureLinkAnchor(editor, link !== null ? linkSelection.current : null);
    if (!anchorRect) {
      if (link !== null) {
        const deskRect = deskRef.current?.getBoundingClientRect();
        const fallback = deskRect
          ? new DOMRect(deskRect.left + Math.max(16, (deskRect.width - 360) / 2), deskRect.top + 12, 1, 1)
          : new DOMRect(16, 80, 1, 1);
        const popW = linkPopRef.current?.offsetWidth || 360;
        const popH = linkPopRef.current?.offsetHeight || 48;
        setLinkPopPos(clampFloatingPos(fallback, popW, popH, 4, 8));
      } else {
        setLinkPopPos(null);
      }
      return;
    }
    if (link === null) {
      const deskRect = deskRef.current?.getBoundingClientRect();
      const clipTop = Math.max(0, deskRect?.top ?? 0);
      const clipBottom = Math.min(window.innerHeight, deskRect?.bottom ?? window.innerHeight);
      if (anchorRect.bottom < clipTop + 2 || anchorRect.top > clipBottom - 2 || anchorRect.right < 0 || anchorRect.left > window.innerWidth) {
        setLinkPopPos(null);
        return;
      }
    }
    const popW = linkPopRef.current?.offsetWidth || (link !== null ? 380 : 340);
    const popH = linkPopRef.current?.offsetHeight || (link !== null ? 48 : 42);
    setLinkPopPos(clampFloatingPos(anchorRect, popW, popH, 6, 8));
  }, [editor, link, linkCardVisible]);

  const updateTableBarPos = useCallback(() => {
    if (!editor || !tableBarVisible) {
      setTableBarPos(null);
      return;
    }
    const table = measureActiveTable(editor);
    const deskRect = deskRef.current?.getBoundingClientRect();
    if (!table) {
      setTableBarPos(null);
      return;
    }
    const tableRect = table.getBoundingClientRect();
    const clipTop = Math.max(0, deskRect?.top ?? 0);
    const clipBottom = Math.min(window.innerHeight, deskRect?.bottom ?? window.innerHeight);
    if (tableRect.bottom < clipTop + 8 || tableRect.top > clipBottom - 8) {
      setTableBarPos(null);
      return;
    }
    const maxWidth = Math.max(220, Math.min(window.innerWidth - 16, (deskRect?.width ?? window.innerWidth) - 16));
    const barW = Math.min(tableBarRef.current?.offsetWidth || 640, maxWidth);
    const barH = tableBarRef.current?.offsetHeight || 36;
    const minTop = Math.max(8, clipTop + 8);
    const maxTop = Math.max(minTop, clipBottom - barH - 8);
    const idealTop = tableRect.top - barH - 8;
    const top = Math.max(minTop, Math.min(idealTop, maxTop));
    const centerX = tableRect.left + tableRect.width / 2;
    const left = Math.max(8, Math.min(centerX - barW / 2, window.innerWidth - barW - 8));
    setTableBarPos({ top, left, maxWidth });
  }, [editor, tableBarVisible]);

  useLayoutEffect(() => {
    updateLinkPopPos();
  }, [updateLinkPopPos, currentLinkHrefForEffects, linkError, copiedHref, editor?.state.selection.from, editor?.state.selection.to]);

  useLayoutEffect(() => {
    updateTableBarPos();
  }, [updateTableBarPos, editor?.state.selection.from, editor?.state.selection.to, outline, finding]);

  useEffect(() => {
    if (!linkCardVisible && !tableBarVisible) return;
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (linkCardVisible) updateLinkPopPos();
        if (tableBarVisible) updateTableBarPos();
      });
    };
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [linkCardVisible, tableBarVisible, updateLinkPopPos, updateTableBarPos]);

  // Escape exits Focus mode only when no dialog, link popover/editor, menu, goal edit, or Find bar is open.
  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !document.querySelector("dialog[open]") &&
        link === null &&
        !linkViewVisible &&
        menu === null &&
        !finding &&
        !pageSetupOpen &&
        goalEdit === null
      ) {
        e.preventDefault();
        setFocus(false);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [focus, link, linkViewVisible, menu, finding, pageSetupOpen, goalEdit]);

  // Attach Mod+F / Mod+H / Mod+K at document level when Docs is active.
  useEffect(() => {
    if (!editor) return;
    const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
    const shortcuts = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.isComposing || e.shiftKey) return;
      if (document.querySelector("dialog[open]")) return;
      const key = e.key.toLowerCase();
      // Mod+F anywhere while Docs is active opens Find.
      if (key === "f" && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setPanel(false);
        setLink(null);
        setLinkError("");
        linkWasActive.current = false;
        setMenu(null);
        setFinding(true);
        return;
      }
      // Ctrl+H (non-Mac or explicit Ctrl) or Mod+Alt+F opens Find & Replace without clobbering macOS Cmd+H hide window.
      if ((key === "h" && e.ctrlKey && !e.altKey) || (key === "h" && !isMac && !e.altKey) || (key === "f" && e.altKey)) {
        e.preventDefault();
        e.stopPropagation();
        setPanel(false);
        setLink(null);
        setLinkError("");
        linkWasActive.current = false;
        setMenu(null);
        setFinding(true);
        return;
      }
      // Mod+K inside the editor opens Link editor.
      if (key === "k" && !e.altKey && editor.view.dom.contains(document.activeElement)) {
        e.preventDefault();
        e.stopPropagation();
        linkSelection.current = { from: editor.state.selection.from, to: editor.state.selection.to };
        linkWasActive.current = editor.isActive("link");
        setFinding(false);
        setMenu(null);
        setLinkPopDismissed(false);
        setLinkError("");
        setLink(editor.getAttributes("link").href ?? "");
      }
    };
    document.addEventListener("keydown", shortcuts, true);
    return () => document.removeEventListener("keydown", shortcuts, true);
  }, [editor]);

  // Focus writing hides the site header until you leave it.
  useEffect(() => {
    document.body.classList.toggle("doc-focus", focus);
    return () => document.body.classList.remove("doc-focus");
  }, [focus]);

  // Close any open toolbar menu/popover on an outside click or Escape, returning focus to the editor.
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest(".doc-menu-wrap")) setMenu(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenu(null);
        editor?.commands.focus();
      }
    };
    addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc, true);
    return () => {
      removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc, true);
    };
  }, [menu, editor]);

  // Close the floating link editor on outside click, and close link editor / popover on Escape returning focus to editor.
  useEffect(() => {
    if (link === null && !linkViewVisible) return;
    const off = (e: PointerEvent) => {
      if (link === null) return;
      const target = e.target as Element | null;
      if (target?.closest(".doc-link-pop") || target?.closest("[data-link-trigger]")) return;
      setLink(null);
      setLinkError("");
      linkWasActive.current = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || menu !== null || document.querySelector("dialog[open]") || goalEdit !== null) return;
      e.preventDefault();
      e.stopPropagation();
      if (link !== null) {
        setLink(null);
        setLinkError("");
        linkWasActive.current = false;
      } else {
        setLinkPopDismissed(true);
      }
      editor?.commands.focus();
    };
    if (link !== null) addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc, true);
    return () => {
      if (link !== null) removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc, true);
    };
  }, [link, linkViewVisible, menu, goalEdit, editor]);

  useEffect(() => {
    if (!editor || !insertRef) return;
    insertRef.current = (id: string) => {
      editor
        .chain()
        .focus()
        .insertContent([
          { type: "attachment", attrs: { id } },
          { type: "paragraph" },
        ])
        .run();
    };
    return () => {
      insertRef.current = null;
    };
  }, [editor, insertRef]);

  const pageDims = useMemo(() => pageSetupDimensions(pageSetup), [pageSetup]);
  const rulerTicks = useMemo(() => {
    const count = Math.floor(pageDims.contentWidthIn);
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [pageDims.contentWidthIn]);

  if (!editor) return null;

  const active = {
    h1: editor.isActive("heading", { level: 1 }),
    h2: editor.isActive("heading", { level: 2 }),
    h3: editor.isActive("heading", { level: 3 }),
    h4: editor.isActive("heading", { level: 4 }),
    anyHeading: editor.isActive("heading"),
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    underline: editor.isActive("underline"),
    strike: editor.isActive("strike"),
    superscript: editor.isActive("superscript"),
    subscript: editor.isActive("subscript"),
    code: editor.isActive("code"),
    bullets: editor.isActive("bulletList"),
    numbered: editor.isActive("orderedList"),
    tasks: editor.isActive("taskList"),
    quote: editor.isActive("blockquote"),
    link: editor.isActive("link"),
    table: editor.isActive("table"),
  };
  const canUndo = editor.can().chain().undo().run();
  const canRedo = editor.can().chain().redo().run();

  // Skip empty headings in Outline!
  const headings: { text: string; pos: number; level: number }[] = [];
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name === "heading" && n.textContent.trim().length > 0) {
      headings.push({ text: n.textContent.trim(), pos, level: n.attrs.level });
    }
  });

  const chain = () => editor.chain().focus();
  const textFormat = editor.getAttributes("docTextFormat") as DocTextFormatAttrs;
  const currentFont = textFormat.fontFamily ?? "";
  const fontOptions = currentFont && !PRESET_FONTS.some((f) => f.toLowerCase() === currentFont.toLowerCase())
    ? [currentFont, ...PRESET_FONTS]
    : PRESET_FONTS;

  const paraType = active.anyHeading ? "heading" : "paragraph";
  const paraAttrs = editor.getAttributes(paraType) as Record<string, unknown>;
  const currentAlign = (typeof paraAttrs.textAlign === "string" ? paraAttrs.textAlign : "left") as "left" | "center" | "right" | "justify";
  const currentLineHeight = typeof paraAttrs.lineHeight === "string" ? paraAttrs.lineHeight : "";
  const hasSpaceBefore = parseLengthPt(typeof paraAttrs.spaceBefore === "string" ? paraAttrs.spaceBefore : null) > 0;
  const hasSpaceAfter = parseLengthPt(typeof paraAttrs.spaceAfter === "string" ? paraAttrs.spaceAfter : null) > 0;

  const currentLinkHref = active.link ? (editor.getAttributes("link").href as string | undefined) : undefined;
  const tableBorderStyle = active.table ? ((editor.getAttributes("table") as { borderStyle?: string }).borderStyle ?? "default") : "default";
  const cellFill = active.table ? ((editor.getAttributes("tableCell").backgroundColor || editor.getAttributes("tableHeader").backgroundColor || "") as string) : "";

  const applyFontSize = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      updateTextFormat(editor, { fontSize: null });
      return;
    }
    const n = parseFloat(trimmed);
    if (!Number.isFinite(n)) return;
    const clamped = Math.max(4, Math.min(144, Math.round(n * 2) / 2));
    setSizeInput(String(clamped));
    updateTextFormat(editor, { fontSize: `${clamped}pt` });
  };

  const stepFontSize = (delta: number) => {
    const current = parseFloat(sizeInput) || parseFloat(currentFontSizeAttr) || 11;
    const next = Math.max(4, Math.min(144, Math.round((current + delta) * 2) / 2));
    setSizeInput(String(next));
    updateTextFormat(editor, { fontSize: `${next}pt` });
  };

  const align = (value: "left" | "center" | "right" | "justify") => {
    chain().updateAttributes("paragraph", { textAlign: value }).updateAttributes("heading", { textAlign: value }).run();
  };

  const setParaAttr = (attrs: Record<string, unknown>) => {
    chain().updateAttributes("paragraph", attrs).updateAttributes("heading", attrs).run();
  };

  const stepIndent = (deltaPt: number) => {
    if (active.tasks) {
      if (deltaPt > 0) chain().sinkListItem("taskItem").run();
      else chain().liftListItem("taskItem").run();
      return;
    }
    if (active.bullets || active.numbered) {
      if (deltaPt > 0) chain().sinkListItem("listItem").run();
      else chain().liftListItem("listItem").run();
      return;
    }
    const currentPt = parseLengthPt(typeof paraAttrs.indentLeft === "string" ? paraAttrs.indentLeft : null);
    const nextPt = Math.max(0, Math.min(360, currentPt + deltaPt));
    setParaAttr({ indentLeft: nextPt > 0 ? `${nextPt}pt` : null });
  };

  const clearFormatting = () => {
    chain()
      .unsetAllMarks()
      .updateAttributes("paragraph", {
        textAlign: null,
        lineHeight: null,
        spaceBefore: null,
        spaceAfter: null,
        indentLeft: null,
        indentRight: null,
        firstLineIndent: null,
        borderTop: null,
        borderBottom: null,
        backgroundColor: null,
        tabSplit: false,
      })
      .updateAttributes("heading", {
        textAlign: null,
        lineHeight: null,
        spaceBefore: null,
        spaceAfter: null,
        indentLeft: null,
        indentRight: null,
        firstLineIndent: null,
        borderTop: null,
        borderBottom: null,
        backgroundColor: null,
        tabSplit: false,
      })
      .run();
  };

  const styleValue = active.h1 ? "h1" : active.h2 ? "h2" : active.h3 ? "h3" : active.h4 ? "h4" : active.quote ? "quote" : "p";
  const applyBlockStyle = (v: string) => {
    if (v === "p") chain().setParagraph().run();
    else if (v === "h1") chain().setHeading({ level: 1 }).run();
    else if (v === "h2") chain().setHeading({ level: 2 }).run();
    else if (v === "h3") chain().setHeading({ level: 3 }).run();
    else if (v === "h4") chain().setHeading({ level: 4 }).run();
    else if (v === "quote") chain().toggleBlockquote().run();
  };

  const docStyle = data.docStyle ?? "minimal";
  const goal = data.goal && data.goal > 0 ? data.goal : 0;
  const readMin = Math.max(1, Math.round(words / 200));
  const setStyle = (id: string) => {
    changeRef.current({ ...latest.current, docStyle: id === "minimal" ? undefined : id });
    setMenu(null);
  };

  function toggleFind() {
    setPanel(false);
    setLink(null);
    setMenu(null);
    setFinding((open) => !open);
  }
  function openLink() {
    setFinding(false);
    setLinkError("");
    setLinkPopDismissed(false);
    setCopiedHref(null);
    linkSelection.current = { from: editor!.state.selection.from, to: editor!.state.selection.to };
    linkWasActive.current = editor!.isActive("link");
    setLink(editor!.getAttributes("link").href ?? "");
    setMenu(null);
  }
  function closeLinkEditor() {
    setLink(null);
    setLinkError("");
    linkWasActive.current = false;
    editor!.commands.focus();
  }
  function applyLink(remove = false) {
    const range = linkSelection.current;
    const extend = Boolean(linkWasActive.current && (!range || range.from === range.to));
    if (remove) {
      const c = chain();
      if (range) c.setTextSelection(range);
      if (extend || linkWasActive.current) c.extendMarkRange("link");
      c.unsetLink().run();
      setLink(null);
      setLinkError("");
      linkWasActive.current = false;
      return;
    }
    const result = normalizeLinkUrl(link ?? "");
    if (result.error) {
      setLinkError(result.error);
      return;
    }
    const c = chain();
    if (range) c.setTextSelection(range);
    if (!result.href) {
      if (extend || linkWasActive.current) c.extendMarkRange("link");
      c.unsetLink().run();
    } else {
      if (extend) c.extendMarkRange("link");
      c.setLink({ href: result.href }).run();
    }
    setLink(null);
    setLinkError("");
    linkWasActive.current = false;
    refresh((n) => n + 1);
  }
  async function copyLink(href: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(href);
      } else {
        const ta = document.createElement("textarea");
        ta.value = href;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      setCopiedHref(href);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => {
        setCopiedHref(null);
        copyTimer.current = null;
      }, 1500);
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  }
  function insertLiveSheet(id: string) {
    chain().insertContent([{ type: "sheetEmbed", attrs: { id } }, { type: "paragraph" }]).run();
    setMenu(null);
  }
  const setCellFill = (color: string | null) => {
    const c = chain();
    if (editor.isActive("tableHeader")) c.updateAttributes("tableHeader", { backgroundColor: color }).run();
    else c.updateAttributes("tableCell", { backgroundColor: color }).run();
    setMenu(null);
  };
  const toggleTableBorders = () => {
    const next = tableBorderStyle === "none" ? "default" : "none";
    chain().updateAttributes("table", { borderStyle: next }).run();
  };

  const pickMenu = (id: string) => setMenu((m) => (m === id ? null : id));
  const sheetItems = items.filter((i) => i.data.type === "sheets" && !i.data.driveTrash);
  const renderAttachment: AttachmentRender = (id, opts) => (
    <EditorAttachment id={id} editable={opts.editable} deleteNode={opts.deleteNode} items={items} onOpen={onOpenAttachment} />
  );

  // ── Menus ──

  const formatMenu = (
    <div className="doc-menu" role="menu" aria-label="Format">
      {(
        [
          ["Bold", () => chain().toggleBold().run(), active.bold, shortcutHint("B")],
          ["Italic", () => chain().toggleItalic().run(), active.italic, shortcutHint("I")],
          ["Underline", () => chain().toggleUnderline().run(), active.underline, shortcutHint("U")],
          ["Strikethrough", () => chain().toggleStrike().run(), active.strike, ""],
          ["Superscript", () => chain().toggleMark("superscript").run(), active.superscript, shortcutHint(".")],
          ["Subscript", () => chain().toggleMark("subscript").run(), active.subscript, shortcutHint(",")],
          ["Inline code", () => chain().toggleCode().run(), active.code, ""],
        ] as [string, () => void, boolean, string][]
      ).map(([label, run, on, hint]) => (
        <button key={label} type="button" role="menuitem" onClick={() => (run(), setMenu(null))} className={on ? "on" : ""}>
          <span>{label}</span>
          {hint && <kbd>{hint}</kbd>}
        </button>
      ))}
      <div className="doc-menu-sep" />
      <div className="doc-menu-label">Lists &amp; indent</div>
      <button type="button" role="menuitem" className={active.tasks ? "on" : ""} onClick={() => (chain().toggleTaskList().run(), setMenu(null))}>
        Checklist
      </button>
      <button type="button" role="menuitem" className={active.bullets ? "on" : ""} onClick={() => (chain().toggleBulletList().run(), setMenu(null))}>
        Bulleted list
      </button>
      <button type="button" role="menuitem" className={active.numbered ? "on" : ""} onClick={() => (chain().toggleOrderedList().run(), setMenu(null))}>
        Numbered list
      </button>
      <button type="button" role="menuitem" onClick={() => (stepIndent(36), setMenu(null))}>
        Increase indent
      </button>
      <button type="button" role="menuitem" onClick={() => (stepIndent(-36), setMenu(null))}>
        Decrease indent
      </button>
      <div className="doc-menu-sep" />
      <button type="button" role="menuitem" onClick={() => (clearFormatting(), setMenu(null))}>
        Clear formatting
      </button>
    </div>
  );

  const insertMenu = (
    <div className="doc-menu doc-insert-menu" role="menu" aria-label="Insert">
      <button type="button" role="menuitem" onClick={openLink}>
        <span>Link…</span>
        <kbd>{shortcutHint("K")}</kbd>
      </button>
      <button type="button" role="menuitem" onClick={() => { setMenu(null); imageInput.current?.click(); }}>
        Image…
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), setMenu(null))}>
        Table (3×3)
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().setHorizontalRule().run(), setMenu(null))}>
        Divider
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().insertContent([{ type: "pageBreak" }, { type: "paragraph" }]).run(), setMenu(null))}>
        <span>Page break</span>
        <kbd>{shortcutHint("↵")}</kbd>
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().insertContent(docDate()).run(), setMenu(null))}>
        Today's date
      </button>
      {menu === "insert" && active.table && (
        <>
          <div className="doc-menu-sep" />
          <button type="button" role="menuitem" onClick={() => (chain().addRowBefore().run(), setMenu(null))}>
            Add row above
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().addRowAfter().run(), setMenu(null))}>
            Add row below
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().addColumnBefore().run(), setMenu(null))}>
            Add column left
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().addColumnAfter().run(), setMenu(null))}>
            Add column right
          </button>
          <button type="button" role="menuitem" disabled={!editor.can().command(deleteRow)} onClick={() => (chain().command(deleteRow).run(), setMenu(null))}>
            Delete row
          </button>
          <button type="button" role="menuitem" disabled={!editor.can().command(deleteColumn)} onClick={() => (chain().command(deleteColumn).run(), setMenu(null))}>
            Delete column
          </button>
          <button type="button" role="menuitem" onClick={() => { toggleTableBorders(); setMenu(null); }}>
            {tableBorderStyle === "none" ? "Show table borders" : "Make table borderless"}
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().deleteTable().run(), setMenu(null))}>
            Delete table
          </button>
        </>
      )}
      <div className="doc-menu-sep" />
      <div className="doc-menu-label">Live table from Sheets</div>
      {sheetItems.length === 0 && <div className="doc-menu-empty">No spreadsheets yet</div>}
      {sheetItems.map((s) => (
        <button key={s.id} type="button" role="menuitem" onClick={() => insertLiveSheet(s.id)}>
          {s.data.name}
        </button>
      ))}
      <div className="doc-menu-sep" />
      <div className="doc-menu-label">Document style</div>
      <div className="doc-style-chips">
        {DOC_STYLES.map((s) => (
          <button key={s.id} type="button" aria-pressed={docStyle === s.id} onClick={() => setStyle(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );

  const exportMenu = (
    <div className="doc-menu" role="menu" aria-label="File">
      <button type="button" role="menuitem" onClick={() => { setMenu(null); importInput.current?.click(); }}>
        Insert document or text…
      </button>
      <button type="button" role="menuitem" onClick={() => { setMenu(null); setPageSetupOpen(true); }}>
        Page setup…
      </button>
      <div className="doc-menu-sep" />
      <div className="doc-menu-label">Download</div>
      <button type="button" role="menuitem" onClick={() => { setMenu(null); void downloadWord(data.name, editor.getJSON(), { items }); }}>
        Word document (.docx)
      </button>
      <button type="button" role="menuitem" onClick={() => (download(data.name + ".md", new Blob([editor.getMarkdown()], { type: "text/markdown" })), foldDocument(), setMenu(null))}>
        Markdown (.md)
      </button>
      <button type="button" role="menuitem" onClick={() => (setMenu(null), window.print())}>
        <span>Print / PDF</span>
        <kbd>{shortcutHint("P")}</kbd>
      </button>
      <div className="doc-menu-sep" />
      <button type="button" role="menuitem" onClick={() => (setFocus(true), setMenu(null))}>
        Focus writing
      </button>
    </div>
  );

  const editMenu = (
    <div className="doc-menu" role="menu" aria-label="Edit">
      <button type="button" role="menuitem" disabled={!canUndo} onClick={() => (chain().undo().run(), setMenu(null))}>
        Undo <kbd>{shortcutHint("Z")}</kbd>
      </button>
      <button type="button" role="menuitem" disabled={!canRedo} onClick={() => (chain().redo().run(), setMenu(null))}>
        Redo <kbd>{shortcutHint("Z", true)}</kbd>
      </button>
      <button type="button" role="menuitem" onClick={toggleFind}>
        <span>{finding ? "Close find and replace" : "Find and replace"}</span>
        <kbd>{shortcutHint("F")}</kbd>
      </button>
    </div>
  );

  const viewMenu = (
    <div className="doc-menu" role="menu" aria-label="View">
      <button type="button" role="menuitemcheckbox" aria-checked={outline} onClick={() => {
        outlineTouched.current = true;
        toggleOutline(!outline);
        setMenu(null);
      }}>
        Document outline {outline && <span aria-hidden>✓</span>}
      </button>
      <button type="button" role="menuitem" onClick={() => (setPageSetupOpen(true), setMenu(null))}>
        Page setup…
      </button>
      <button type="button" role="menuitem" onClick={() => (setFocus(true), setMenu(null))}>
        Focus writing
      </button>
    </div>
  );

  const alignmentButtons = (
    <span className="doc-quick" role="group" aria-label="Paragraph alignment">
      {(["left", "center", "right", "justify"] as const).map((value) => (
        <button
          key={value}
          type="button"
          className="doc-tool-icon"
          title={"Align " + value}
          aria-label={"Align " + value}
          aria-pressed={currentAlign === value}
          onClick={() => align(value)}
        >
          <ToolSvg>
            <path
              d={
                value === "left"
                  ? "M3 5h14M3 9h9M3 13h14M3 17h9"
                  : value === "center"
                    ? "M3 5h14M6 9h8M3 13h14M6 17h8"
                    : value === "right"
                      ? "M3 5h14M8 9h9M3 13h14M8 17h9"
                      : "M3 5h14M3 9h14M3 13h14M3 17h14"
              }
            />
          </ToolSvg>
        </button>
      ))}
    </span>
  );

  const colorControls = (
    <>
      <div className="doc-menu-wrap" style={{ position: "relative" }}>
        <button
          type="button"
          className="doc-color-btn"
          title="Text color"
          aria-label="Text color"
          aria-haspopup="dialog"
          aria-expanded={menu === "textColor"}
          onClick={() => pickMenu("textColor")}
        >
          <span className="doc-color-glyph">A</span>
          <span className="doc-color-bar" style={{ background: textFormat.color || "currentColor" }} />
        </button>
        {menu === "textColor" && (
          <div className="doc-pop" role="dialog" aria-label="Text color" onMouseDown={(e) => e.stopPropagation()}>
            <div className="doc-pop-head">Text color</div>
            <div className="doc-swatches">
              {TEXT_COLOR_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`doc-swatch${textFormat.color?.toLowerCase() === c ? " on" : ""}`}
                  style={{ background: c }}
                  title={c}
                  aria-label={`Color ${c}`}
                  onClick={() => { updateTextFormat(editor, { color: c }); setMenu(null); }}
                />
              ))}
            </div>
            <div className="doc-color-foot">
              <label className="doc-color-custom">
                <input
                  type="color"
                  aria-label="Custom text color"
                  value={textFormat.color || "#202124"}
                  onChange={(e) => updateTextFormat(editor, { color: e.target.value })}
                />
                Custom
              </label>
              <button type="button" className="doc-pop-reset" onClick={() => { updateTextFormat(editor, { color: null }); setMenu(null); }}>
                Reset
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="doc-menu-wrap" style={{ position: "relative" }}>
        <button
          type="button"
          className="doc-color-btn"
          title="Highlight color"
          aria-label="Highlight color"
          aria-haspopup="dialog"
          aria-expanded={menu === "highlight"}
          onClick={() => pickMenu("highlight")}
        >
          <span className="doc-color-glyph">
            <ToolSvg size={15}>
              <path d="M12.5 3.5 16.5 7.5 8 16H4v-4l8.5-8.5z" />
              <path d="m10.5 5.5 4 4" />
            </ToolSvg>
          </span>
          <span className="doc-color-bar" style={{ background: textFormat.backgroundColor || "transparent", border: textFormat.backgroundColor ? "0" : "1px solid var(--edit-line)" }} />
        </button>
        {menu === "highlight" && (
          <div className="doc-pop" role="dialog" aria-label="Highlight color" onMouseDown={(e) => e.stopPropagation()}>
            <div className="doc-pop-head">Highlight color</div>
            <div className="doc-swatches">
              {HIGHLIGHT_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`doc-swatch${textFormat.backgroundColor?.toLowerCase() === c ? " on" : ""}`}
                  style={{ background: c }}
                  title={c}
                  aria-label={`Highlight ${c}`}
                  onClick={() => {
                    const selection = window.getSelection();
                    const rect = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;
                    updateTextFormat(editor, { backgroundColor: c });
                    if (rect?.width) motionRect(rect, "highlight");
                    setMenu(null);
                  }}
                />
              ))}
            </div>
            <div className="doc-color-foot">
              <button type="button" className="doc-pop-reset" onClick={() => { updateTextFormat(editor, { backgroundColor: null }); setMenu(null); }}>
                None
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );

  const spacingControl = (
    <div className="doc-menu-wrap" style={{ position: "relative" }}>
      <button
        type="button"
        className="doc-tool-icon"
        title="Line and paragraph spacing"
        aria-label="Line and paragraph spacing"
        aria-haspopup="menu"
        aria-expanded={menu === "spacing"}
        onClick={() => pickMenu("spacing")}
      >
        <ToolSvg>
          <path d="M9 5h8M9 10h8M9 15h8" />
          <path d="M4.5 4v12M2.5 6l2-2 2 2M2.5 14l2 2 2-2" />
        </ToolSvg>
      </button>
      {menu === "spacing" && (
        <div className="doc-pop doc-spacing-pop" role="menu" aria-label="Line and paragraph spacing" onMouseDown={(e) => e.stopPropagation()}>
          {LINE_SPACINGS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="menuitemradio"
              aria-checked={currentLineHeight === opt.value}
              onClick={() => { setParaAttr({ lineHeight: opt.value }); setMenu(null); }}
            >
              <span>{opt.label}</span>
              {currentLineHeight === opt.value && <span aria-hidden>✓</span>}
            </button>
          ))}
          <div className="doc-menu-sep" />
          <button
            type="button"
            role="menuitem"
            onClick={() => { setParaAttr({ spaceBefore: hasSpaceBefore ? "0pt" : "12pt" }); setMenu(null); }}
          >
            {hasSpaceBefore ? "Remove space before paragraph" : "Add space before paragraph"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { setParaAttr({ spaceAfter: hasSpaceAfter ? "0pt" : "10pt" }); setMenu(null); }}
          >
            {hasSpaceAfter ? "Remove space after paragraph" : "Add space after paragraph"}
          </button>
        </div>
      )}
    </div>
  );

  const fontFamilySelect = (
    <select
      className="doc-font-select"
      aria-label="Font family"
      value={currentFont}
      onChange={(e) => updateTextFormat(editor, { fontFamily: e.target.value || null })}
    >
      <option value="">Default font</option>
      {fontOptions.map((f) => (
        <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>
      ))}
    </select>
  );

  const fontSizeStepper = (
    <span className="doc-size-stepper" role="group" aria-label="Font size">
      <button type="button" aria-label="Decrease font size" title="Decrease font size" onClick={() => stepFontSize(-1)}>
        −
      </button>
      <input
        aria-label="Font size"
        list="doc-font-sizes"
        inputMode="decimal"
        placeholder="Size"
        value={sizeInput}
        onChange={(e) => setSizeInput(e.target.value)}
        onBlur={() => applyFontSize(sizeInput)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            applyFontSize(sizeInput);
            editor.commands.focus();
          }
        }}
      />
      <datalist id="doc-font-sizes">
        {PRESET_SIZES.map((n) => <option key={n} value={n} />)}
      </datalist>
      <button type="button" aria-label="Increase font size" title="Increase font size" onClick={() => stepFontSize(1)}>
        +
      </button>
    </span>
  );

  const formatPanel = (
    <div className="doc-panel" role="group" aria-label="Formatting panel">
      <div className="doc-panel-row">
        <span className="doc-panel-label">Font</span>
        {fontFamilySelect}
        {fontSizeStepper}
        {colorControls}
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Align</span>
        {alignmentButtons}
        {spacingControl}
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Style</span>
        <select aria-label="Block style" value={styleValue} onChange={(e) => applyBlockStyle(e.target.value)}>
          <option value="p">Normal text</option>
          <option value="h1">Heading 1</option>
          <option value="h2">Heading 2</option>
          <option value="h3">Heading 3</option>
          <option value="h4">Heading 4</option>
          <option value="quote">Quote</option>
        </select>
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Format</span>
        <Tool icon="bold" label={`Bold (${shortcutHint("B")})`} active={active.bold} onClick={() => chain().toggleBold().run()} />
        <Tool icon="italic" label={`Italic (${shortcutHint("I")})`} active={active.italic} onClick={() => chain().toggleItalic().run()} />
        <Tool icon="underline" label={`Underline (${shortcutHint("U")})`} active={active.underline} onClick={() => chain().toggleUnderline().run()} />
        <Tool icon="strike" label="Strikethrough" active={active.strike} onClick={() => chain().toggleStrike().run()} />
        <Tool icon="link" label={`Insert link (${shortcutHint("K")})`} active={active.link} onClick={openLink} dataLinkTrigger />
        <button type="button" aria-label="Checklist" aria-pressed={active.tasks} onClick={() => chain().toggleTaskList().run()}>☑</button>
        <Tool icon="bullets" label="Bulleted list" active={active.bullets} onClick={() => chain().toggleBulletList().run()} />
        <Tool icon="numbered" label="Numbered list" active={active.numbered} onClick={() => chain().toggleOrderedList().run()} />
        <button type="button" aria-label="Decrease indent" onClick={() => stepIndent(-36)}>⇤</button>
        <button type="button" aria-label="Increase indent" onClick={() => stepIndent(36)}>⇥</button>
        <button type="button" aria-label="Clear formatting" onClick={clearFormatting}>Tx</button>
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Theme</span>
        <div className="doc-style-chips">
          {DOC_STYLES.map((s) => (
            <button key={s.id} type="button" aria-pressed={docStyle === s.id} onClick={() => setStyle(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <button type="button" className="doc-panel-done" onClick={() => setPanel(false)}>
        Done
      </button>
    </div>
  );

  // Dynamic @page style for printing exact paper size, orientation, and margins.
  const printPageCss = `@media print { @page { size: ${pageDims.cssSize}; margin: ${pageSetup.marginTop}in ${pageSetup.marginRight}in ${pageSetup.marginBottom}in ${pageSetup.marginLeft}in; } }`;

  return (
    <AttachmentContext.Provider value={renderAttachment}>
      <ItemsContext.Provider value={items}>
        <style>{printPageCss}</style>

        <input
          ref={importInput}
          type="file"
          accept={documentAccept}
          hidden
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (!file) return;
            try {
              validateWorkspaceFile(file, "docs");
              setImportNotice("");
              if (/\.(md|markdown)$/i.test(file.name)) {
                const content = await file.text();
                if (!editor.isDestroyed) chain().insertContent(content, { contentType: "markdown" }).run();
              } else {
                const mod = await import("./document-import");
                const warnings: string[] = [];
                if (typeof mod.importDocumentWithMeta === "function") {
                  const res = await mod.importDocumentWithMeta(file, (message) => warnings.push(message));
                  if (res.pageSetup) updatePageSetup({ ...DEFAULT_PAGE_SETUP, ...res.pageSetup });
                  if (!editor.isDestroyed) {
                    if (editor.isEmpty) editor.commands.setContent(res.doc);
                    else chain().insertContent(res.doc.content ?? []).run();
                  }
                } else {
                  const content = await mod.importDocument(file, (message) => warnings.push(message));
                  if (!editor.isDestroyed) {
                    if (editor.isEmpty) editor.commands.setContent(content);
                    else chain().insertContent(content.content ?? []).run();
                  }
                }
                setImportNotice(warnings.join(" "));
              }
              setImportError("");
            } catch (error) {
              setImportError(error instanceof Error ? error.message : "Could not insert this file.");
            }
          }}
        />

        <input
          ref={imageInput}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif"
          hidden
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) insertImageFileRef.current(file);
          }}
        />

        {importError && <div role="alert" className="editor-error">{importError} <button type="button" onClick={() => setImportError("")}>Dismiss</button></div>}
        {importNotice && <div role="status" className="editor-error">{importNotice} <button type="button" onClick={() => setImportNotice("")}>Dismiss</button></div>}

        {!focus && !phone && (
          <div className="editor-menubar doc-menubar" role="group" aria-label="Document menus">
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "export"} onClick={() => pickMenu("export")}>File</button>
              {menu === "export" && exportMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "edit"} onClick={() => pickMenu("edit")}>Edit</button>
              {menu === "edit" && editMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "view"} onClick={() => pickMenu("view")}>View</button>
              {menu === "view" && viewMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "insert"} onClick={() => pickMenu("insert")}>Insert</button>
              {menu === "insert" && insertMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "format"} onClick={() => pickMenu("format")}>Format</button>
              {menu === "format" && formatMenu}
            </div>
          </div>
        )}

        {!focus && !phone && (
          <div
            className="tools doc-tools"
            role="toolbar"
            aria-label="Document tools"
            onMouseDown={(e) => {
              if (!(e.target as Element).closest("select, input")) e.preventDefault();
            }}
          >
            <Tool icon="sidebar" label="Outline" active={outline} onClick={() => ((outlineTouched.current = true), toggleOutline(!outline))} />
            <span className="doc-sep" />
            <Tool icon="undo" label={`Undo (${shortcutHint("Z")})`} disabled={!canUndo} onClick={() => chain().undo().run()} />
            <Tool icon="redo" label={`Redo (${shortcutHint("Z", true)})`} disabled={!canRedo} onClick={() => chain().redo().run()} />
            <button type="button" className="doc-tool-icon" title={`Print (${shortcutHint("P")})`} aria-label={`Print (${shortcutHint("P")})`} onClick={() => window.print()}>
              <ToolSvg>
                <path d="M6 7V3h8v4M6 14H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-2" />
                <rect x="6" y="11" width="8" height="6" rx="0.5" />
              </ToolSvg>
            </button>
            <span className="doc-sep" />
            <select
              className="doc-style-dropdown"
              aria-label="Text style"
              value={styleValue}
              onChange={(e) => applyBlockStyle(e.target.value)}
            >
              <option value="p">Normal text</option>
              <option value="h1">Heading 1</option>
              <option value="h2">Heading 2</option>
              <option value="h3">Heading 3</option>
              <option value="h4">Heading 4</option>
              <option value="quote">Quote</option>
            </select>
            <span className="doc-sep" />
            {fontFamilySelect}
            <span className="doc-sep" />
            {fontSizeStepper}
            <span className="doc-sep" />
            <span className="doc-quick" role="group" aria-label="Text formatting">
              <Tool icon="bold" label={`Bold (${shortcutHint("B")})`} active={active.bold} onClick={() => chain().toggleBold().run()} />
              <Tool icon="italic" label={`Italic (${shortcutHint("I")})`} active={active.italic} onClick={() => chain().toggleItalic().run()} />
              <Tool icon="underline" label={`Underline (${shortcutHint("U")})`} active={active.underline} onClick={() => chain().toggleUnderline().run()} />
              <button type="button" className="doc-tool-icon" title="Strikethrough" aria-label="Strikethrough" aria-pressed={active.strike} onClick={() => chain().toggleStrike().run()}>
                <ToolSvg>
                  <path d="M14 5.5c-.7-1-2-1.5-3.8-1.5-2.3 0-3.7 1.1-3.7 2.6 0 .8.3 1.4.8 1.9" />
                  <path d="M5.7 14.2c.8 1.2 2.2 1.8 4.4 1.8 2.5 0 4.1-1.2 4.1-2.9 0-.8-.3-1.4-.9-1.9" />
                  <path d="M3 10h14" />
                </ToolSvg>
              </button>
              {colorControls}
            </span>
            <span className="doc-sep" />
            <Tool icon="link" label={`Insert link (${shortcutHint("K")})`} active={active.link} onClick={openLink} dataLinkTrigger />
            <span className="doc-sep" />
            {alignmentButtons}
            {spacingControl}
            <span className="doc-sep" />
            <span className="doc-quick" role="group" aria-label="Lists and indent">
              <button type="button" className="doc-tool-icon" title="Checklist" aria-label="Checklist" aria-pressed={active.tasks} onClick={() => chain().toggleTaskList().run()}>
                <ToolSvg>
                  <rect x="2.5" y="3.5" width="4.5" height="4.5" rx="0.7" />
                  <path d="m3.5 5.8 1 1 2-2.2" />
                  <path d="M9.5 5.8h8" />
                  <rect x="2.5" y="11.5" width="4.5" height="4.5" rx="0.7" />
                  <path d="M9.5 13.8h8" />
                </ToolSvg>
              </button>
              <Tool icon="list-ul" label="Bulleted list" active={active.bullets} onClick={() => chain().toggleBulletList().run()} />
              <button type="button" className="doc-tool-icon" title="Numbered list" aria-label="Numbered list" aria-pressed={active.numbered} onClick={() => chain().toggleOrderedList().run()}>
                <ToolSvg>
                  <path d="M8.5 5.5h9M8.5 10h9M8.5 14.5h9" />
                  <path d="M3.2 4.5 4.2 3.8V7M3 11.4c0-.9 1.6-.9 1.6 0 0 .6-1.6 1.6-1.6 1.6h1.8M3 14.4h1.6l-.9 1h.3c.8 0 .8 1.4 0 1.4H3" strokeWidth="1.2" />
                </ToolSvg>
              </button>
              <button type="button" className="doc-tool-icon" title="Decrease indent" aria-label="Decrease indent" onClick={() => stepIndent(-36)}>
                <ToolSvg>
                  <path d="M3 4.5h14M8.5 8.5h8.5M8.5 12h8.5M3 15.5h14" />
                  <path d="m6 8.2-2.5 2 2.5 2" />
                </ToolSvg>
              </button>
              <button type="button" className="doc-tool-icon" title="Increase indent" aria-label="Increase indent" onClick={() => stepIndent(36)}>
                <ToolSvg>
                  <path d="M3 4.5h14M8.5 8.5h8.5M8.5 12h8.5M3 15.5h14" />
                  <path d="m3.5 8.2 2.5 2-2.5 2" />
                </ToolSvg>
              </button>
            </span>
            <span className="doc-sep" />
            <button type="button" className="doc-tool-icon" title="Clear formatting" aria-label="Clear formatting" onClick={clearFormatting}>
              <ToolSvg>
                <path d="M5 4h9M10 4l-3 11M4.5 16l3.5-2" />
                <path d="m12.5 11.5 4 4m0-4-4 4" />
              </ToolSvg>
            </button>
          </div>
        )}

        {!focus && phone && (
          <div className="tools doc-tools doc-tools-compact" role="toolbar" aria-label="Document tools" onMouseDown={(e) => e.preventDefault()}>
            <Tool icon="sidebar" label="Outline" active={outline} onClick={() => ((outlineTouched.current = true), toggleOutline(!outline))} />
            <Tool icon="search" label="Find and replace" active={finding} onClick={toggleFind} />
            <Tool icon="undo" label={`Undo (${shortcutHint("Z")})`} disabled={!canUndo} onClick={() => chain().undo().run()} />
            <Tool icon="redo" label={`Redo (${shortcutHint("Z", true)})`} disabled={!canRedo} onClick={() => chain().redo().run()} />
            <button type="button" className={`doc-menu-btn ${panel ? "on" : ""}`} aria-expanded={panel} onClick={() => { setFinding(false); setPanel((p) => !p); }}>
              Aa Format
            </button>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "insert"} onClick={() => (setPanel(false), pickMenu("insert"))}>
                Insert <ChevronIcon dir="down" size={11} />
              </button>
              {menu === "insert" && insertMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "export"} onClick={() => (setPanel(false), pickMenu("export"))}>
                File <ChevronIcon dir="down" size={11} />
              </button>
              {menu === "export" && exportMenu}
            </div>
          </div>
        )}

        {/* Floating Contextual Table Toolbar (zero layout shift) */}
        {tableBarVisible && (
          <div
            ref={tableBarRef}
            className="doc-table-bar"
            role="toolbar"
            aria-label="Table tools"
            style={
              tableBarPos
                ? { top: tableBarPos.top, left: tableBarPos.left, maxWidth: tableBarPos.maxWidth }
                : { top: -9999, left: -9999, visibility: "hidden", pointerEvents: "none" }
            }
            onMouseDown={(e) => e.preventDefault()}
          >
            <span className="doc-table-bar-label">Table</span>
            <button type="button" onClick={() => chain().addRowBefore().run()}>+ Row above</button>
            <button type="button" onClick={() => chain().addRowAfter().run()}>+ Row below</button>
            <button type="button" onClick={() => chain().addColumnBefore().run()}>+ Col left</button>
            <button type="button" onClick={() => chain().addColumnAfter().run()}>+ Col right</button>
            <span className="doc-sep" />
            <button type="button" disabled={!editor.can().command(deleteRow)} onClick={() => chain().command(deleteRow).run()}>Del row</button>
            <button type="button" disabled={!editor.can().command(deleteColumn)} onClick={() => chain().command(deleteColumn).run()}>Del col</button>
            <span className="doc-sep" />
            <button type="button" disabled={!editor.can().mergeCells()} onClick={() => chain().mergeCells().run()}>Merge</button>
            <button type="button" disabled={!editor.can().splitCell()} onClick={() => chain().splitCell().run()}>Split</button>
            <span className="doc-sep" />
            <div className="doc-menu-wrap" style={{ position: "relative" }}>
              <button type="button" aria-haspopup="dialog" aria-expanded={menu === "cellFill"} onClick={() => pickMenu("cellFill")}>
                Cell fill <ChevronIcon dir="down" size={11} />
              </button>
              {menu === "cellFill" && (
                <div className="doc-pop doc-pop--right" role="dialog" aria-label="Cell fill color" onMouseDown={(e) => e.stopPropagation()}>
                  <div className="doc-pop-head">Cell background</div>
                  <div className="doc-swatches">
                    {HIGHLIGHT_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`doc-swatch${cellFill.toLowerCase() === c ? " on" : ""}`}
                        style={{ background: c }}
                        aria-label={`Fill ${c}`}
                        onClick={() => setCellFill(c)}
                      />
                    ))}
                  </div>
                  <div className="doc-color-foot">
                    <button type="button" className="doc-pop-reset" onClick={() => setCellFill(null)}>
                      None
                    </button>
                  </div>
                </div>
              )}
            </div>
            <button type="button" aria-pressed={tableBorderStyle === "none"} onClick={toggleTableBorders}>
              {tableBorderStyle === "none" ? "Borderless" : "All borders"}
            </button>
            <span className="doc-sep" />
            <button type="button" className="danger" onClick={() => chain().deleteTable().run()}>Delete table</button>
          </div>
        )}

        {focus && (
          <button type="button" className="doc-focus-exit action" onClick={() => setFocus(false)}>
            Exit focus <span className="kbd">Esc</span>
          </button>
        )}

        {finding && <DocFind editor={editor} close={() => { setFinding(false); editor.commands.focus(); }} />}

        {/* Floating Anchored Link Popover */}
        {linkViewVisible && currentLinkHref && (
          <div
            ref={linkPopRef}
            className={`doc-link-pop${linkPopPos?.placement === "above" ? " doc-link-pop--above" : ""}`}
            role="group"
            aria-label="Link actions"
            style={
              linkPopPos
                ? { top: linkPopPos.top, left: linkPopPos.left }
                : { top: -9999, left: -9999, visibility: "hidden", pointerEvents: "none" }
            }
            onMouseDown={(e) => {
              if (!(e.target as Element).closest("a")) e.preventDefault();
            }}
          >
            <span className="doc-link-pop-icon" aria-hidden="true">
              <ToolSvg size={14}>
                <circle cx="10" cy="10" r="7" />
                <path d="M3 10h14M10 3a11 11 0 0 1 0 14M10 3a11 11 0 0 0 0 14" />
              </ToolSvg>
            </span>
            <a href={currentLinkHref} target="_blank" rel="noopener noreferrer" title={currentLinkHref}>
              {currentLinkHref}
            </a>
            <span className="doc-link-pop-actions">
              <button
                type="button"
                className={`doc-link-icon-btn${copiedHref === currentLinkHref ? " is-copied" : ""}`}
                title={copiedHref === currentLinkHref ? "Copied" : "Copy link"}
                aria-label={copiedHref === currentLinkHref ? "Link copied" : "Copy link"}
                onClick={() => void copyLink(currentLinkHref)}
              >
                {copiedHref === currentLinkHref ? (
                  <>
                    <ToolSvg size={14}>
                      <path d="m4 10.5 4 4 8-9" />
                    </ToolSvg>
                    <span className="doc-link-copied-label">Copied</span>
                  </>
                ) : (
                  <ToolSvg size={14}>
                    <rect x="7" y="7" width="9" height="9" rx="1.5" />
                    <path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" />
                  </ToolSvg>
                )}
              </button>
              <button
                type="button"
                className="doc-link-icon-btn"
                title="Edit link"
                aria-label="Edit link"
                onClick={openLink}
              >
                <ToolSvg size={14}>
                  <path d="M13.5 3.5 16.5 6.5 7 16H4v-3l9.5-9.5z" />
                  <path d="m11.5 5.5 3 3" />
                </ToolSvg>
              </button>
              <button
                type="button"
                className="doc-link-icon-btn danger"
                title="Remove link"
                aria-label="Remove link"
                onClick={() => chain().extendMarkRange("link").unsetLink().run()}
              >
                <ToolSvg size={14}>
                  <path d="M8.5 11.5 7 13a2.83 2.83 0 0 1-4-4l2.5-2.5a2.83 2.83 0 0 1 4 0" />
                  <path d="M11.5 8.5 13 7a2.83 2.83 0 0 1 4 4l-2.5 2.5a2.83 2.83 0 0 1-4 0" />
                  <path d="M3 3l14 14" />
                </ToolSvg>
              </button>
            </span>
          </div>
        )}

        {/* Floating In-Place Link Editor */}
        {link !== null && !finding && (
          <div
            ref={linkPopRef}
            className={`doc-link-pop doc-link-editor${linkPopPos?.placement === "above" ? " doc-link-pop--above" : ""}`}
            role="dialog"
            aria-label="Link address"
            style={
              linkPopPos
                ? { top: linkPopPos.top, left: linkPopPos.left }
                : { top: -9999, left: -9999, visibility: "hidden", pointerEvents: "none" }
            }
          >
            <span className="doc-link-pop-icon" aria-hidden="true">
              <ToolSvg size={14}>
                <path d="M8.5 11.5a3.5 3.5 0 0 0 5 0l2.5-2.5a3.5 3.5 0 0 0-5-5L9.5 5.5" />
                <path d="M11.5 8.5a3.5 3.5 0 0 0-5 0L4 11a3.5 3.5 0 0 0 5 5l1.5-1.5" />
              </ToolSvg>
            </span>
            <input
              autoFocus
              aria-label="Link address"
              placeholder="https://example.com or mailto:…"
              value={link}
              onChange={(e) => { setLink(e.target.value); setLinkError(""); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  closeLinkEditor();
                }
              }}
            />
            <button type="button" className="solid" onClick={() => applyLink()}>
              Apply
            </button>
            <button type="button" onClick={closeLinkEditor}>
              Cancel
            </button>
            {linkError && <div className="doc-link-error" role="alert">{linkError}</div>}
          </div>
        )}

        <section className="paperdesk" ref={deskRef}>
          {outline && (
            <aside className="docoutline" aria-label="Outline">
              <small>OUTLINE</small>
              {headings.length === 0 && <p className="m-0 text-[12px] text-muted">No headings yet. Add Heading 1 or 2 and an outline appears here.</p>}
              {headings.map((h) => (
                <button
                  key={h.pos}
                  style={{ paddingLeft: h.level * 10 }}
                  onClick={() => {
                    if (phone) {
                      toggleOutline(false);
                      const heading = editor.view.nodeDOM(h.pos);
                      if (heading instanceof HTMLElement) heading.scrollIntoView({ block: "start" });
                    } else {
                      chain().setTextSelection(h.pos + 1).scrollIntoView().run();
                    }
                  }}
                >
                  {h.text}
                </button>
              ))}
              <small>{formatWordCount(words, selectedWords)}</small>
            </aside>
          )}
          <div className="doc-sheet" style={pageSheetStyle(pageSetup)}>
            {!focus && !phone && (
              <div className="doc-ruler" aria-hidden="true">
                <div className="doc-ruler-margin doc-ruler-margin--left" />
                <div className="doc-ruler-scale">
                  {rulerTicks.map((n) => (
                    <span key={n} style={{ left: `${(n / pageDims.contentWidthIn) * 100}%` }}>{n}</span>
                  ))}
                </div>
                <div className="doc-ruler-margin doc-ruler-margin--right" />
              </div>
            )}
            <article className={`doc-style-${docStyle} ${focus ? "doc-focus-article" : ""}`}>
              <EditorContent editor={editor} />
            </article>
          </div>
        </section>

        {!focus && (
          <footer className="doc-footer doc-statusbar" role="status" aria-live="polite">
            <span className="doc-status-metrics">
              {formatWordCount(words, selectedWords)} · {characters} {characters === 1 ? "character" : "characters"}
              {editor.state.selection.empty ? "" : " selected"} · {readMin} min read
            </span>
            <span className="doc-status-right">
              {goal > 0 ? (
                <span className="doc-goal" title={`Writing goal: ${goal} words`}>
                  <span className="doc-goal-bar" aria-hidden>
                    {Array.from({ length: 12 }, (_, i) => (
                      <i key={i} className={i < Math.round(Math.min(1, words / goal) * 12) ? "on" : ""} />
                    ))}
                  </span>
                  {words}/{goal} words
                  <button type="button" onClick={() => setGoalEdit(String(goal))}>
                    Edit goal
                  </button>
                </span>
              ) : (
                <button type="button" className="doc-goal-btn" onClick={() => setGoalEdit("300")}>
                  Set a writing goal
                </button>
              )}
              {goalEdit !== null && (
                <span className="doc-goal-edit">
                  <input
                    autoFocus
                    type="number"
                    min={10}
                    max={100000}
                    aria-label="Words goal"
                    value={goalEdit}
                    onChange={(e) => setGoalEdit(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setGoalEdit(null);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const n = Math.max(10, Math.round(Number(goalEdit) || 0));
                      changeRef.current({ ...latest.current, goal: n });
                      setGoalEdit(null);
                    }}
                  >
                    Save
                  </button>
                  {goal > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        changeRef.current({ ...latest.current, goal: undefined });
                        setGoalEdit(null);
                      }}
                    >
                      Clear
                    </button>
                  )}
                  <button type="button" onClick={() => setGoalEdit(null)}>
                    Cancel
                  </button>
                </span>
              )}
            </span>
          </footer>
        )}

        {!focus && phone && panel && formatPanel}
        {pageSetupOpen && (
          <PageSetupDialog
            value={pageSetup}
            onApply={updatePageSetup}
            onClose={() => setPageSetupOpen(false)}
          />
        )}
      </ItemsContext.Provider>
    </AttachmentContext.Provider>
  );
}

/** Read-only renderer for a shared document link. */
export function DocsView({
  data,
}: {
  data: {
    name: string;
    document?: JSONContent;
    body?: string;
    docStyle?: string;
    pageSetup?: PageSetup;
    attachments?: Record<string, SharedAttachment>;
  };
}) {
  const editor = useEditor({
    extensions: baseExtensions,
    editable: false,
    content: data.document ?? data.body ?? "",
    contentType: data.document ? "json" : "markdown",
    editorProps: { attributes: { class: "page-body", "aria-label": "Document body" } },
  });
  if (!editor) return null;
  const docStyle = data.docStyle ?? "minimal";
  const pageSetup = data.pageSetup ?? DEFAULT_PAGE_SETUP;
  const renderAttachment: AttachmentRender = (id) => <SharedAttachmentView id={id} attachment={data.attachments?.[id]} />;
  return (
    <AttachmentContext.Provider value={renderAttachment}>
      <div className="tools doc-tools doc-view-tools" role="group" aria-label="Read-only document actions">
        <span className="view-badge">Read only</span>
        <button type="button" title="Download Word document (.docx)" onClick={() => void downloadWord(data.name, editor.getJSON(), { attachments: data.attachments })}>
          Download DOCX
        </button>
        <button type="button" onClick={() => download(data.name + ".md", new Blob([editor.getMarkdown()], { type: "text/markdown" }))}>
          Download Markdown
        </button>
        <button type="button" onClick={() => window.print()}>
          Print / PDF
        </button>
      </div>
      <section className="paperdesk">
        <div className="doc-sheet doc-view-sheet" style={pageSheetStyle(pageSetup)}>
          <article className={`doc-style-${docStyle}`}>
            <h1 className="doc-view-title">{data.name}</h1>
            <EditorContent editor={editor} />
          </article>
        </div>
      </section>
    </AttachmentContext.Provider>
  );
}
