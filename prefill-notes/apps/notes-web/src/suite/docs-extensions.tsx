import { SheetEmbed } from "./docs-sheet-embed";
export { SheetEmbed } from "./docs-sheet-embed";
import { useContext, useRef, useState } from "react";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import { Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { CodeBlockCopy } from "./code-block-copy";
import type { Data } from "./storage";
import { AttachmentContext } from "./docs-context";
import { safeImageSrc, safeStyleValue } from "./docs-format";
import { DocTextFormat, Superscript, Subscript, DocParagraphStyle, DocTable, DocTableCell, DocTableHeader } from "./docs-schema-format";
import { docSlash } from "./docs-slash";
export type { DocTextFormatAttrs } from "./docs-schema-format";
export { updateTextFormat } from "./docs-text-update";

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
export function makeExtensions(sheets: () => { id: string; name: string }[], pickImage?: () => void) {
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
export const baseExtensions = makeExtensions(() => []);

export function markdown(data: Data) {
  return data.document ? new MarkdownManager({ extensions: baseExtensions }).serialize(data.document) : (data.body ?? "");
}
