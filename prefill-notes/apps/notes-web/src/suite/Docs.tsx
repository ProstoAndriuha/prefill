import { createContext, useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type Editor, type JSONContent, type NodeViewProps, type Range, type ReactNodeViewProps } from "@tiptap/react";
import { Extension, getTextBetween, getTextSerializersFromSchema, Mark, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import { TableKit } from "@tiptap/extension-table";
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
import { AttachmentErrorNotice, useAttachmentImage, useSheetPreview } from "./bits";
import { Modal } from "./Modal";
import { EditorGlyph } from "./EditorGlyph";
import { documentAccept, validateWorkspaceFile } from "./import-formats";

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

async function downloadWord(name: string, doc: JSONContent, source: { items: Item[] } | { attachments?: Record<string, SharedAttachment> }) {
  const embeds = new Map<string, DocxEmbed>();
  const attachments = "attachments" in source ? source.attachments : undefined;
  // A shared snapshot can only use its bundled files, never the viewer's Drive.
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
}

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

// ── a live spreadsheet table embedded in a document: ::sheet[id]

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

// ── slash commands for Docs

type DocCmd = { title: string; hint?: string; keywords: string; run: (e: Editor, r: Range) => void };

function docCommands(sheets: { id: string; name: string }[]): DocCmd[] {
  const line = (e: Editor, r: Range) => e.chain().focus().deleteRange(r);
  return [
    { title: "Text", hint: "plain", keywords: "paragraph normal", run: (e, r) => line(e, r).setParagraph().run() },
    { title: "Heading 1", hint: "H1", keywords: "title large heading", run: (e, r) => line(e, r).setHeading({ level: 1 }).run() },
    { title: "Heading 2", hint: "H2", keywords: "subtitle heading", run: (e, r) => line(e, r).setHeading({ level: 2 }).run() },
    { title: "Heading 3", hint: "H3", keywords: "heading small", run: (e, r) => line(e, r).setHeading({ level: 3 }).run() },
    { title: "Bulleted list", hint: "-", keywords: "unordered points ul", run: (e, r) => line(e, r).toggleBulletList().run() },
    { title: "Numbered list", hint: "1.", keywords: "ordered ol steps", run: (e, r) => line(e, r).toggleOrderedList().run() },
    { title: "Quote", hint: ">", keywords: "blockquote callout cite", run: (e, r) => line(e, r).toggleBlockquote().run() },
    { title: "Code block", hint: "```", keywords: "code pre snippet", run: (e, r) => line(e, r).toggleCodeBlock().run() },
    { title: "Divider", hint: "---", keywords: "rule hr line separator", run: (e, r) => line(e, r).setHorizontalRule().run() },
    { title: "Today's date", hint: "date", keywords: "today date now calendar", run: (e, r) => line(e, r).insertContent(docDate()).run() },
    { title: "Table", hint: "3×3", keywords: "grid rows columns table", run: (e, r) => line(e, r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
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

function docSlash(sheets: () => { id: string; name: string }[]) {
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
            const all = docCommands(options());
            const q = query.trim().toLowerCase();
            if (!q) return all.slice(0, 10);
            return all.filter((c) => c.title.toLowerCase().includes(q) || c.keywords.includes(q)).slice(0, 9);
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

// Formatting is stored in the document JSON so it survives reloads and sync.
const DocTextFormat = Mark.create({
  name: "docTextFormat",
  addAttributes() {
    return Object.fromEntries(["fontFamily", "fontSize", "color"].map((key) => [key, {
      default: null,
      parseHTML: (el: HTMLElement) => el.style[key as "fontFamily" | "fontSize" | "color"] || null,
      renderHTML: (attrs: Record<string, string | null>) => attrs[key] ? { style: `${key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}:${attrs[key]}` } : {},
    }]));
  },
  parseHTML() { return [{ tag: "span[data-doc-format]" }]; },
  renderHTML({ HTMLAttributes }) { return ["span", { ...HTMLAttributes, "data-doc-format": "" }, 0]; },
});
const DocAlignment = Extension.create({
  name: "docAlignment",
  addGlobalAttributes() {
    return [{ types: ["paragraph", "heading"], attributes: {
      textAlign: {
        default: null,
        parseHTML: (el: HTMLElement) => el.style.textAlign || null,
        renderHTML: (attrs: { textAlign?: string }) => attrs.textAlign ? { style: `text-align:${attrs.textAlign}` } : {},
      },
    } }];
  },
});

function makeExtensions(sheets: () => { id: string; name: string }[]) {
  return [
    StarterKit.configure({ link: { openOnClick: false } }),
    DocTextFormat,
    DocAlignment,
    CodeBlockCopy,
    TableKit,
    Markdown,
    AttachmentBlock,
    SheetEmbed,
    docSlash(sheets),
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

function Tool({ icon, label, onClick, active, disabled }: { icon: IconName; label: string; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}>
      <EditorGlyph name={icon} />
    </button>
  );
}

export function Docs({
  data,
  change,
  items = [],
  onOpenAttachment,
  insertRef,
}: {
  data: Data;
  change: (data: Data) => void;
  items?: Item[];
  onOpenAttachment?: (id: string) => void;
  insertRef?: MutableRefObject<((id: string) => void) | null>;
}) {
  const phone = usePhone();
  const [outline, toggleOutline] = useState(false);
  const outlineTouched = useRef(false);
  const [link, setLink] = useState<string | null>(null);
  const linkSelection = useRef<{ from: number; to: number } | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState("");
  const [importNotice, setImportNotice] = useState("");
  const [, refresh] = useState(0);
  const [menu, setMenu] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [panel, setPanel] = useState(false);
  const [focus, setFocus] = useState(false);
  const [goalEdit, setGoalEdit] = useState<string | null>(null);
  const [headingsCount, setHeadingsCount] = useState(0);
  const [words, setWords] = useState(0);
  const [selectedWords, setSelectedWords] = useState(0);
  const [characters, setCharacters] = useState(0);
  const latest = useRef(data);
  latest.current = data;
  const changeRef = useRef(change);
  changeRef.current = change;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const sheetsRef = useRef<{ id: string; name: string }[]>([]);
  sheetsRef.current = items.filter((i) => i.data.type === "sheets" && !i.data.driveTrash).map((i) => ({ id: i.id, name: i.data.name }));
  const extensions = useRef(makeExtensions(() => sheetsRef.current));

  const editor = useEditor({
    extensions: extensions.current,
    content: data.document ?? data.body ?? "",
    contentType: data.document ? "json" : "markdown",
    editorProps: { attributes: { class: "page-body prose-placeholder", "aria-label": "Document body" } },
    onUpdate: ({ editor }) => {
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
    const update = () => {
      refresh((n) => n + 1);
      const { doc, selection } = editor.state;
      // Moving the cursor should not segment the entire document again.
      if (doc !== countedDoc) {
        countedDoc = doc;
        const text = editor.getText(textOptions);
        setWords(countWords(text));
        totalCharacters = countCharacters(text);
        let n = 0;
        doc.descendants((node) => {
          if (node.type.name === "heading" && node.attrs.level <= 3) n++;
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

  // Outline: only shown when the document has enough sections to justify it, and always closed on phones.
  useEffect(() => {
    if (outlineTouched.current) return;
    if (phone) toggleOutline(false);
    else toggleOutline(headingsCount >= 2);
  }, [phone, headingsCount]);

  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]") && !link && menu === null) {
        e.preventDefault();
        setFocus(false);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [focus, link, menu]);

  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const shortcuts = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing) return;
      if (e.key.toLowerCase() === "f" || e.key.toLowerCase() === "h") {
        e.preventDefault(); e.stopPropagation();
        setPanel(false); setLink(null); setMenu(null); setFinding(true);
      } else if (e.key.toLowerCase() === "k") {
        e.preventDefault(); e.stopPropagation();
        linkSelection.current = { from: editor.state.selection.from, to: editor.state.selection.to };
        setFinding(false); setMenu(null);
        setLink(editor.getAttributes("link").href ?? "https://");
      }
    };
    dom.addEventListener("keydown", shortcuts, true);
    return () => dom.removeEventListener("keydown", shortcuts, true);
  }, [editor]);

  // Focus writing hides the site header until you leave it.
  useEffect(() => {
    document.body.classList.toggle("doc-focus", focus);
    return () => document.body.classList.remove("doc-focus");
  }, [focus]);

  // Close any open toolbar menu on an outside click or Escape.
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest(".doc-menu-wrap")) setMenu(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc);
    };
  }, [menu]);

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

  if (!editor) return null;
  const active = {
    h1: editor.isActive("heading", { level: 1 }),
    h2: editor.isActive("heading", { level: 2 }),
    h3: editor.isActive("heading", { level: 3 }),
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    underline: editor.isActive("underline"),
    strike: editor.isActive("strike"),
    code: editor.isActive("code"),
    bullets: editor.isActive("bulletList"),
    numbered: editor.isActive("orderedList"),
    quote: editor.isActive("blockquote"),
    link: editor.isActive("link"),
    table: editor.isActive("table"),
  };
  const canUndo = editor.can().chain().undo().run();
  const canRedo = editor.can().chain().redo().run();
  const headings: { text: string; pos: number; level: number }[] = [];
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name === "heading") headings.push({ text: n.textContent, pos, level: n.attrs.level });
  });
  const chain = () => editor.chain().focus();
  const textFormat = editor.getAttributes("docTextFormat") as Record<string, string | null>;
  const setTextFormat = (key: string, value: string) => {
    chain().setMark("docTextFormat", { ...textFormat, [key]: value || null }).run();
  };
  const align = (value: string) => {
    chain().updateAttributes("paragraph", { textAlign: value }).updateAttributes("heading", { textAlign: value }).run();
  };
  const styleName = active.h1 ? "Heading 1" : active.h2 ? "Heading 2" : active.h3 ? "Heading 3" : active.bullets ? "Bulleted list" : active.numbered ? "Numbered list" : active.quote ? "Quote" : "Paragraph";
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
    linkSelection.current = { from: editor!.state.selection.from, to: editor!.state.selection.to };
    setLink(editor!.getAttributes("link").href ?? "https://");
    setMenu(null);
  }
  function applyLink(remove = false) {
    const range = linkSelection.current;
    const href = (link ?? "").trim();
    if (range) chain().setTextSelection(range).run();
    if (remove || !href) chain().unsetLink().run();
    else if (/^https?:\/\//i.test(href)) chain().setLink({ href }).run();
    setLink(null);
    refresh((n) => n + 1);
  }
  function insertLiveSheet(id: string) {
    chain().insertContent([{ type: "sheetEmbed", attrs: { id } }, { type: "paragraph" }]).run();
    setMenu(null);
  }
  const pickMenu = (id: string) => setMenu((m) => (m === id ? null : id));
  const sheetItems = items.filter((i) => i.data.type === "sheets" && !i.data.driveTrash);
  const renderAttachment: AttachmentRender = (id, opts) => (
    <EditorAttachment id={id} editable={opts.editable} deleteNode={opts.deleteNode} items={items} onOpen={onOpenAttachment} />
  );

  const styleMenu = (
    <div className="doc-menu" role="menu" aria-label="Text style">
      {(
        [
          ["Paragraph", () => chain().setParagraph().run(), !active.h1 && !active.h2 && !active.h3],
          ["Heading 1", () => chain().toggleHeading({ level: 1 }).run(), active.h1],
          ["Heading 2", () => chain().toggleHeading({ level: 2 }).run(), active.h2],
          ["Heading 3", () => chain().toggleHeading({ level: 3 }).run(), active.h3],
          ["Bulleted list", () => chain().toggleBulletList().run(), active.bullets],
          ["Numbered list", () => chain().toggleOrderedList().run(), active.numbered],
          ["Quote", () => chain().toggleBlockquote().run(), active.quote],
        ] as [string, () => void, boolean][]
      ).map(([label, run, on]) => (
        <button key={label} type="button" role="menuitemradio" aria-checked={on} onClick={() => (run(), setMenu(null))} className={on ? "on" : ""}>
          {label}
        </button>
      ))}
    </div>
  );
  const formatMenu = (
    <div className="doc-menu" role="menu" aria-label="Format">
      {(
        [
          ["Bold", () => chain().toggleBold().run(), active.bold, `${modKey} B`],
          ["Italic", () => chain().toggleItalic().run(), active.italic, `${modKey} I`],
          ["Underline", () => chain().toggleUnderline().run(), active.underline, `${modKey} U`],
          ["Strikethrough", () => chain().toggleStrike().run(), active.strike, ""],
          ["Inline code", () => chain().toggleCode().run(), active.code, ""],
          ["Clear formatting", () => chain().unsetAllMarks().clearNodes().run(), false, ""],
        ] as [string, () => void, boolean, string][]
      ).map(([label, run, on, hint]) => (
        <button key={label} type="button" role="menuitem" onClick={() => (run(), setMenu(null))} className={on ? "on" : ""}>
          <span>{label}</span>
          {hint && <kbd>{hint}</kbd>}
        </button>
      ))}
    </div>
  );
  const insertMenu = (
    <div className="doc-menu doc-insert-menu" role="menu" aria-label="Insert">
      <button type="button" role="menuitem" onClick={openLink}>
        Link…
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), setMenu(null))}>
        Table (3×3)
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().setHorizontalRule().run(), setMenu(null))}>
        Divider
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().insertContent(docDate()).run(), setMenu(null))}>
        Today's date
      </button>
      {menu === "insert" && active.table && (
        <>
          <div className="doc-menu-sep" />
          <button type="button" role="menuitem" onClick={() => (chain().addRowAfter().run(), setMenu(null))}>
            Add row below
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().addColumnAfter().run(), setMenu(null))}>
            Add column after
          </button>
          <button type="button" role="menuitem" disabled={!editor.can().command(deleteRow)} onClick={() => (chain().command(deleteRow).run(), setMenu(null))}>
            Delete row
          </button>
          <button type="button" role="menuitem" disabled={!editor.can().command(deleteColumn)} onClick={() => (chain().command(deleteColumn).run(), setMenu(null))}>
            Delete column
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().deleteTable().run(), setMenu(null))}>
            Remove table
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
      <div className="doc-menu-sep" />
      <div className="doc-menu-label">Download</div>
      <button type="button" role="menuitem" onClick={() => { setMenu(null); void downloadWord(data.name, editor.getJSON(), { items }); }}>
        Word document (.docx)
      </button>
      <button type="button" role="menuitem" onClick={() => (download(data.name + ".md", new Blob([editor.getMarkdown()], { type: "text/markdown" })), setMenu(null))}>
        Markdown (.md)
      </button>
      <button type="button" role="menuitem" onClick={() => (setMenu(null), window.print())}>
        Print / PDF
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
        Undo <kbd>{modKey} Z</kbd>
      </button>
      <button type="button" role="menuitem" disabled={!canRedo} onClick={() => (chain().redo().run(), setMenu(null))}>
        Redo <kbd>{modKey} Shift Z</kbd>
      </button>
      <button type="button" role="menuitem" onClick={toggleFind}>
        {finding ? "Close find and replace" : "Find and replace"}
      </button>
    </div>
  );
  const viewMenu = (
    <div className="doc-menu" role="menu" aria-label="View">
      <button type="button" role="menuitemcheckbox" aria-checked={outline} onClick={() => {
        outlineTouched.current = true;
        toggleOutline(!outline);
        setMenu(null);
      }}>Document outline {outline && <span aria-hidden>✓</span>}</button>
      <button type="button" role="menuitem" onClick={() => (setFocus(true), setMenu(null))}>Focus writing</button>
    </div>
  );
  const fontControls = (
    <>
      <select aria-label="Font family" value={textFormat.fontFamily ?? ""} onChange={(e) => setTextFormat("fontFamily", e.target.value)}>
        <option value="">Default font</option>
        <option value="Arial">Arial</option>
        <option value="Georgia">Georgia</option>
        <option value="Times New Roman">Times New Roman</option>
        <option value="Courier New">Courier New</option>
      </select>
      <select aria-label="Font size" value={textFormat.fontSize ?? ""} onChange={(e) => setTextFormat("fontSize", e.target.value)}>
        <option value="">Size</option>
        {[8, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48].map((n) => <option key={n} value={n + "pt"}>{n}</option>)}
      </select>
      <select aria-label="Text color" value={textFormat.color ?? ""} onChange={(e) => setTextFormat("color", e.target.value)}>
        <option value="">Text color</option>
        {[["#202124", "Black"], ["#c5221f", "Red"], ["#b06000", "Orange"], ["#137333", "Green"], ["#0b57d0", "Blue"], ["#7627bb", "Purple"]].map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
    </>
  );
  const alignmentControls = (
    <span className="doc-quick" role="group" aria-label="Paragraph alignment">
      {(["left", "center", "right"] as const).map((value) => (
        <button key={value} type="button" title={"Align " + value} aria-label={"Align " + value}
          aria-pressed={editor.getAttributes(active.h1 || active.h2 || active.h3 ? "heading" : "paragraph").textAlign === value}
          onClick={() => align(value)}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d={value === "left" ? "M3 5h14M3 9h9M3 13h14M3 17h9" : value === "center" ? "M3 5h14M6 9h8M3 13h14M6 17h8" : "M3 5h14M8 9h9M3 13h14M8 17h9"} />
          </svg>
        </button>
      ))}
    </span>
  );
  const formatPanel = (
    <div className="doc-panel" role="group" aria-label="Formatting panel">
      <div className="doc-panel-row">
        <span className="doc-panel-label">Font</span>
        {fontControls}
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Align</span>
        {alignmentControls}
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Style</span>
        {(
          [
            ["Text", () => chain().setParagraph().run(), !active.h1 && !active.h2 && !active.h3],
            ["H1", () => chain().toggleHeading({ level: 1 }).run(), active.h1],
            ["H2", () => chain().toggleHeading({ level: 2 }).run(), active.h2],
            ["H3", () => chain().toggleHeading({ level: 3 }).run(), active.h3],
          ] as [string, () => void, boolean][]
        ).map(([label, run, on]) => (
          <button key={label} type="button" aria-pressed={on} onClick={run}>
            {label}
          </button>
        ))}
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Format</span>
        <Tool icon="bold" label="Bold" active={active.bold} onClick={() => chain().toggleBold().run()} />
        <Tool icon="italic" label="Italic" active={active.italic} onClick={() => chain().toggleItalic().run()} />
        <Tool icon="underline" label="Underline" active={active.underline} onClick={() => chain().toggleUnderline().run()} />
        <Tool icon="strike" label="Strikethrough" active={active.strike} onClick={() => chain().toggleStrike().run()} />
        <Tool icon="link" label="Link" active={active.link} onClick={openLink} />
        <Tool icon="bullets" label="Bulleted list" active={active.bullets} onClick={() => chain().toggleBulletList().run()} />
        <Tool icon="numbered" label="Numbered list" active={active.numbered} onClick={() => chain().toggleOrderedList().run()} />
        <Tool icon="quote" label="Quote" active={active.quote} onClick={() => chain().toggleBlockquote().run()} />
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Style</span>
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

  return (
    <AttachmentContext.Provider value={renderAttachment}>
      <ItemsContext.Provider value={items}>
        <input ref={importInput} type="file" accept={documentAccept} hidden onChange={async (e) => {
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
              const { importDocument } = await import("./document-import");
              const warnings: string[] = [];
              const content = await importDocument(file, (message) => warnings.push(message));
              if (!editor.isDestroyed) chain().insertContent(content.content ?? []).run();
              setImportNotice(warnings.join(" "));
            }
            setImportError("");
          } catch (error) {
            setImportError(error instanceof Error ? error.message : "Could not insert this file.");
          }
        }} />
        {importError && <div role="alert" className="editor-error">{importError} <button onClick={() => setImportError("")}>Dismiss</button></div>}
        {importNotice && <div role="status" className="editor-error">{importNotice} <button onClick={() => setImportNotice("")}>Dismiss</button></div>}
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
            <span className="ml-auto" />
            <div className="doc-style-select">
              <label>
                <span className="sr-only">Document style</span>
                <select aria-label="Document style" value={docStyle} onChange={(e) => setStyle(e.target.value)}>
                  {DOC_STYLES.map((s) => <option key={s.id} value={s.id}>Style: {s.label}</option>)}
                </select>
              </label>
            </div>
          </div>
        )}
        {!focus && !phone && (
          <div className="tools doc-tools" role="toolbar" aria-label="Document tools" onMouseDown={(e) => { if (!(e.target as Element).closest("select")) e.preventDefault(); }}>
            <Tool icon="sidebar" label="Outline" active={outline} onClick={() => ((outlineTouched.current = true), toggleOutline(!outline))} />
            <span className="doc-sep" />
            <Tool icon="undo" label="Undo" disabled={!canUndo} onClick={() => chain().undo().run()} />
            <Tool icon="redo" label="Redo" disabled={!canRedo} onClick={() => chain().redo().run()} />
            <span className="doc-sep" />
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "style"} onClick={() => pickMenu("style")} title={`Text style · ${styleName}`}>
                {styleName === "Paragraph" ? "Normal text" : styleName} <span aria-hidden>▾</span>
              </button>
              {menu === "style" && styleMenu}
            </div>
            <span className="doc-sep" />
            {fontControls}
            <span className="doc-sep" />
            <span className="doc-quick" role="group" aria-label="Quick formatting">
              <Tool icon="bold" label="Bold" active={active.bold} onClick={() => chain().toggleBold().run()} />
              <Tool icon="italic" label="Italic" active={active.italic} onClick={() => chain().toggleItalic().run()} />
              <Tool icon="underline" label="Underline" active={active.underline} onClick={() => chain().toggleUnderline().run()} />
            </span>
            <span className="doc-sep" />
            {alignmentControls}
            <span className="doc-sep" />
            <span className="doc-quick" role="group" aria-label="Lists and links">
              <Tool icon="link" label="Insert link" active={active.link} onClick={openLink} />
              <Tool icon="list-ul" label="Bulleted list" active={active.bullets} onClick={() => chain().toggleBulletList().run()} />
            </span>
          </div>
        )}
        {!focus && phone && (
          <div className="tools doc-tools doc-tools-compact" role="toolbar" aria-label="Document tools" onMouseDown={(e) => e.preventDefault()}>
            <Tool icon="sidebar" label="Outline" active={outline} onClick={() => ((outlineTouched.current = true), toggleOutline(!outline))} />
            <Tool icon="search" label="Find and replace" active={finding} onClick={toggleFind} />
            <Tool icon="undo" label="Undo" disabled={!canUndo} onClick={() => chain().undo().run()} />
            <Tool icon="redo" label="Redo" disabled={!canRedo} onClick={() => chain().redo().run()} />
            <button type="button" className={`doc-menu-btn ${panel ? "on" : ""}`} aria-expanded={panel} onClick={() => { setFinding(false); setPanel((p) => !p); }}>
              Aa Format
            </button>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "insert"} onClick={() => (setPanel(false), pickMenu("insert"))}>
                Insert <span aria-hidden>▾</span>
              </button>
              {menu === "insert" && insertMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "export"} onClick={() => (setPanel(false), pickMenu("export"))}>
                File <span aria-hidden>▾</span>
              </button>
              {menu === "export" && exportMenu}
            </div>
          </div>
        )}
        {focus && (
          <button type="button" className="doc-focus-exit action" onClick={() => setFocus(false)}>
            Exit focus <span className="kbd">Esc</span>
          </button>
        )}
        {finding && <DocFind editor={editor} close={() => { setFinding(false); editor.commands.focus(); }} />}
        {link !== null && (
          <div className="doc-link-editor" role="dialog" aria-label="Link address">
            <input
              autoFocus
              aria-label="Link address"
              placeholder="https://…"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setLink(null);
                }
              }}
            />
            <button type="button" className="solid" onClick={() => applyLink()}>
              Apply
            </button>
            <button type="button" onClick={() => applyLink(true)}>
              Remove
            </button>
            <button type="button" onClick={() => setLink(null)}>
              Cancel
            </button>
          </div>
        )}
        <section className="paperdesk">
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
                      // Navigate without focusing the editor and raising the keyboard.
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
          <div className="doc-sheet">
            {!focus && !phone && (
              <div className="doc-ruler" aria-hidden="true">
                <div className="doc-ruler-margin" />
                <div className="doc-ruler-scale">{[1, 2, 3, 4, 5, 6].map((n) => <span key={n}>{n}</span>)}</div>
                <div className="doc-ruler-margin" />
              </div>
            )}
          <article className={`doc-style-${docStyle} ${focus ? "doc-focus-article" : ""}`}>
            <EditorContent editor={editor} />
            <footer className="doc-footer">
              <span>
                {formatWordCount(words, selectedWords)} · {characters} {characters === 1 ? "character" : "characters"}
                {editor.state.selection.empty ? "" : " selected"} · {readMin} min read
              </span>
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
            </footer>
          </article>
          </div>
        </section>
        {!focus && phone && panel && formatPanel}
      </ItemsContext.Provider>
    </AttachmentContext.Provider>
  );
}

/** Read-only renderer for a shared document link. */
export function DocsView({
  data,
}: {
  data: { name: string; document?: JSONContent; body?: string; attachments?: Record<string, SharedAttachment> };
}) {
  const editor = useEditor({
    extensions: baseExtensions,
    editable: false,
    content: data.document ?? data.body ?? "",
    contentType: data.document ? "json" : "markdown",
    editorProps: { attributes: { class: "page-body", "aria-label": "Document body" } },
  });
  if (!editor) return null;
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
        <article>
          <h1>{data.name}</h1>
          <EditorContent editor={editor} />
        </article>
      </section>
    </AttachmentContext.Provider>
  );
}
