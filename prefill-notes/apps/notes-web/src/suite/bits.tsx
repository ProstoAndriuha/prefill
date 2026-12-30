import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { JSONContent } from "@tiptap/react";
import { fileKind } from "../notes/files";
import { bytes, describeAttachmentError, isFile, type AttachmentFailure, type Data, type Item } from "./storage";
import { parseCSV } from "./grid";
import { workspaceFileType } from "./import-formats";

const PdfPreview = lazy(() => import("../screens/PdfPreview"));

export type Kind = "folder" | "docs" | "sheets" | "image" | "pdf" | "epub" | "csv" | "markdown" | "audio" | "video" | "archive" | "other";

/** What a Drive item looks like at a glance. */
export function kindOf(item: Item): Kind {
  const d = item.data;
  if (d.type === "folder") return "folder";
  if (d.type === "docs") return "docs";
  if (d.type === "sheets") return "sheets";
  const name = d.name ?? "";
  if (isFile(item) && /\.(docx|odt|html|htm)$/i.test(name)) return "docs";
  if (isFile(item) && workspaceFileType(name) === "sheets" && !/\.csv$/i.test(name)) return "sheets";
  if (/\.csv$/i.test(name)) return "csv";
  if (/\.(md|markdown)$/i.test(name)) return "markdown";
  if (/\.epub$/i.test(name) || d.mime === "application/epub+zip") return "epub";
  const k = fileKind(d.mime ?? "", name);
  if (k === "image" || k === "pdf" || k === "audio" || k === "video") return k;
  if (/\.(zip|rar|7z|tar|gz)$/i.test(name)) return "archive";
  if (/\.(txt|json|log)$/i.test(name) || (d.mime ?? "").startsWith("text/")) return "markdown";
  return "other";
}

export const KIND_LABEL: Record<Kind, string> = {
  folder: "Folder",
  docs: "Document",
  sheets: "Spreadsheet",
  image: "Image",
  pdf: "PDF",
  epub: "EPUB",
  csv: "CSV table",
  markdown: "Text / Markdown",
  audio: "Audio",
  video: "Video",
  archive: "Archive",
  other: "File",
};

const KIND_COLOR: Record<Kind, string> = {
  folder: "#E6BE58",
  docs: "#A48BEA",
  sheets: "#4DC5B1",
  image: "#72A8E8",
  pdf: "#E89570",
  epub: "#DE8C9F",
  csv: "#4DC5B1",
  markdown: "#A48BEA",
  audio: "#E6BE58",
  video: "#E89570",
  archive: "#b8b3a7",
  other: "#b8b3a7",
};

const APP_LABEL: Record<string, string> = { notes: "Notes", journal: "Journal", tasks: "Tasks", drive: "Drive", docs: "Docs", sheets: "Sheets", books: "Books" };
export const appLabel = (id: string) => APP_LABEL[id] ?? id;

/** Each file type gets its own shape and a restrained colour, so images, tables and text are told apart at a glance. */
export function FileGlyph({ kind, size = 20, tile = false }: { kind: Kind; size?: number; tile?: boolean }) {
  const color = KIND_COLOR[kind];
  const svg = (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden shapeRendering="crispEdges">
      {kind === "image" && (
        <>
          <rect x="2" y="3" width="12" height="10" />
          <path d="M2.5 11l3.5-3 2.5 2 2-2 3 3" />
          <rect x="10" y="5" width="2" height="2" fill="currentColor" stroke="none" />
        </>
      )}
      {kind === "csv" && (
        <>
          <rect x="2" y="3" width="12" height="10" />
          <path d="M2 6.5h12M2 9.8h12M6 3v10M10 3v10" />
        </>
      )}
      {kind === "sheets" && (
        <>
          <rect x="2" y="2" width="12" height="12" />
          <path d="M2 6h12M2 10h12M6 2v12M10 2v12" strokeWidth="1.3" />
        </>
      )}
      {kind === "docs" && (
        <>
          <path d="M3 2h7l3 3v9H3z" />
          <path d="M5.5 7h5M5.5 9.5h5M5.5 12h3" strokeWidth="1.4" />
        </>
      )}
      {kind === "markdown" && (
        <>
          <path d="M3 2h7l3 3v9H3z" />
          <path d="M5 11V7l1.8 2L8.6 7v4M10.4 7v4M9.2 9.8l1.2 1.4 1.2-1.4" strokeWidth="1.3" />
        </>
      )}
      {kind === "epub" && <path d="M8 4Q5 2 1 3v10q4-1 7 1 3-2 7-1V3q-4-1-7 1v10" />}
      {kind === "pdf" && (
        <>
          <path d="M3 2h7l3 3v9H3z" />
          <path d="M5 9h6M5 11.5h4" strokeWidth="1.4" />
          <rect x="5" y="4.5" width="4" height="2" fill="currentColor" stroke="none" />
        </>
      )}
      {kind === "audio" && <path d="M2 8h1.5V5H5v6h1.5V3H8v10h1.5V5H11v3h1.5V7h1" strokeWidth="1.5" />}
      {kind === "video" && (
        <>
          <rect x="2" y="3.5" width="12" height="9" />
          <path d="M6.5 6l3.5 2-3.5 2z" fill="currentColor" stroke="none" />
        </>
      )}
      {kind === "archive" && (
        <>
          <rect x="2" y="4" width="12" height="9" />
          <path d="M2 4l1.5-2h9L14 4M8 4v9M6 6h4M6 8.5h4" strokeWidth="1.3" />
        </>
      )}
      {kind === "folder" && <path d="M1.5 4h5l1.5 1.5h6.5v8h-13z" />}
      {kind === "other" && (
        <>
          <path d="M3 2h7l3 3v9H3z" />
          <path d="M6 8h4M6 10.5h4" strokeWidth="1.4" />
        </>
      )}
    </svg>
  );
  if (!tile) return <span className="file-glyph-svg" style={{ color: "var(--ink)" }}>{svg}</span>;
  return (
    <span className="file-glyph" style={{ ["--gc" as string]: color }}>
      {svg}
    </span>
  );
}

export type AttachmentImageState = { url: string; loading: boolean; failed: AttachmentFailure | null; retry: () => void };

/** Decrypt an image item to an object URL, keeping the reason when it cannot be loaded. */
export function useAttachmentImage(item: Item | undefined): AttachmentImageState {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState<AttachmentFailure | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const key = item ? `${item.id}:${item.version}:${attempt}` : "";
  useEffect(() => {
    let live = true;
    let href = "";
    setUrl("");
    setFailed(null);
    if (!item || !isFile(item) || kindOf(item) !== "image" || item.data.driveTrash) return;
    setLoading(true);
    bytes(item).then(
      (b) => {
        if (!live) return;
        href = URL.createObjectURL(new Blob([b as BlobPart], { type: item.data.mime || "image/*" }));
        setUrl(href);
        setLoading(false);
      },
      (e) => {
        if (!live) return;
        setFailed(describeAttachmentError(e));
        setLoading(false);
      },
    );
    return () => {
      live = false;
      if (href) URL.revokeObjectURL(href);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { url, loading, failed, retry: () => setAttempt((n) => n + 1) };
}

/** Decrypt an image item to an object URL for thumbnails and previews. */
export function useImageUrl(item: Item | undefined): string {
  return useAttachmentImage(item).url;
}

/** A clear explanation when a file cannot be shown, with the actions that can fix it. */
export function AttachmentErrorNotice({ failure, onRetry, onDownload }: { failure: AttachmentFailure; onRetry?: () => void; onDownload?: () => void }) {
  return (
    <div className="attach-error" role="alert">
      <div className="attach-error-copy">
        <strong>{failure.title}</strong>
        <span>{failure.detail}</span>
      </div>
      {(onRetry && failure.canRetry) || onDownload ? (
        <div className="attach-error-actions">
          {onRetry && failure.canRetry && (
            <button type="button" className="solid" onClick={onRetry}>
              Try again
            </button>
          )}
          {onDownload && (
            <button type="button" onClick={onDownload}>
              Download
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function ImageThumb({ item, className = "" }: { item: Item; className?: string }) {
  const url = useImageUrl(item);
  if (!url) return <FileGlyph kind="image" size={20} tile />;
  return <img src={url} alt="" className={`file-thumb ${className}`} draggable={false} />;
}

/** Plain text of a Tiptap document (or markdown body) for previews and word counts. */
export function docText(data: Pick<Data, "document" | "body">): string {
  if (data.document) {
    const out: string[] = [];
    const walk = (n: JSONContent) => {
      if (typeof n.text === "string") out.push(n.text);
      if (n.type === "paragraph" || n.type === "heading" || n.type === "listItem" || n.type === "blockquote" || n.type === "codeBlock") out.push("\n");
      n.content?.forEach(walk);
    };
    walk(data.document);
    return out.join("").replace(/\n{2,}/g, "\n").trim();
  }
  return (data.body ?? "")
    .replace(/::attachment\[[^\]]*\]/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`>#-]/g, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function docWords(data: Pick<Data, "document" | "body">): number {
  const text = docText(data);
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

export function excerpt(text: string, max = 140): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 1).trimEnd() + "…" : one;
}

export function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function fmtWhen(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `Today, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
  if (d.toDateString() === y) return "Yesterday";
  return d.getFullYear() === now.getFullYear() ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : fmtDate(ms);
}

/** "2026-12-17" → "17 Dec entry"; other labels stay as names. */
export function linkLabel(name: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(name)) {
    const d = new Date(name + "T12:00:00");
    return `${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })} entry`;
  }
  return name;
}

/** A rough byte count for records that have no stored size (docs, sheets, folders). */
export function itemBytes(item: Item): number {
  const d = item.data;
  if (d.size) return d.size;
  if (d.type === "docs") return Math.round((JSON.stringify(d.document ?? d.body ?? "").length * 3) / 4);
  if (d.type === "sheets") return d.ironcalc ? Math.round((d.ironcalc.length * 3) / 4) : Math.round(JSON.stringify(d.tabs ?? "").length);
  if (d.type === "folder") return 0;
  return d.data ? Math.round((d.data.length * 3) / 4) : 0;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export type SheetPreviewData = { rows: string[][]; totalRows: number; totalCols: number; sheets: string[] };

/** Load the top-left corner of a spreadsheet for thumbnails, cards and embeds. */
export function useSheetPreview(data: Data | undefined, version = 0, maxRows = 6, maxCols = 7): SheetPreviewData | null {
  const [preview, setPreview] = useState<SheetPreviewData | null>(null);
  const ready = !!data && (!!data.ironcalc || !!data.tabs?.length);
  useEffect(() => {
    let live = true;
    if (!ready || !data) return;
    void import("./workbook").then(({ workbookPreview }) =>
      workbookPreview({ ironcalc: data.ironcalc, tabs: data.tabs }, maxRows, maxCols).then(
        (p) => live && setPreview(p),
        () => {},
      ),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, data?.ironcalc, data?.tabs, version, maxRows, maxCols]);
  return preview;
}

export function MiniSheet({ rows, maxCols = 5, maxRows = 5, className = "" }: { rows: string[][]; maxCols?: number; maxRows?: number; className?: string }) {
  const head = rows[0] ?? [];
  const body = rows.slice(1, 1 + maxRows);
  if (!head.some((c) => c !== "")) return <span className="mini-sheet-empty">Empty sheet</span>;
  return (
    <table className={`mini-sheet ${className}`} aria-hidden>
      <thead>
        <tr>
          {head.slice(0, maxCols).map((c, i) => (
            <th key={i}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((r, i) => (
          <tr key={i}>
            {Array.from({ length: Math.min(maxCols, Math.max(1, head.length)) }, (_, j) => (
              <td key={j}>{r[j] ?? ""}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SheetThumb({ data, version, className = "" }: { data: Data; version?: number; className?: string }) {
  const preview = useSheetPreview(data, version, 5, 5);
  if (!preview) return <FileGlyph kind="sheets" size={24} tile />;
  return <MiniSheet rows={preview.rows} maxCols={4} maxRows={4} className={className} />;
}

/** Parse a CSV (or text) into a small preview table. */
export function CsvPreview({ text }: { text: string }) {
  const rows = useMemo(() => {
    try {
      return parseCSV(text.replace(/\r\n?/g, "\n"));
    } catch {
      return text.split(/\r?\n/).map((l) => l.split(","));
    }
  }, [text]);
  const cols = Math.max(0, ...rows.map((r) => r.length));
  const shown = rows.slice(0, 9);
  const cut = rows.length > shown.length || cols > 8;
  return (
    <div className="csv-preview">
      <div className="table-scroll">
        <table>
          <thead>
            {shown.slice(0, 1).map((r, i) => (
              <tr key={i}>
                {r.slice(0, 8).map((c, j) => (
                  <th key={j}>{c || "—"}</th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {shown.slice(1).map((r, i) => (
              <tr key={i}>
                {Array.from({ length: Math.min(8, cols) }, (_, j) => (
                  <td key={j}>{r[j] ?? ""}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="preview-note">
        Showing {Math.min(shown.length, rows.length)} of {rows.length} rows{cols > 8 ? ` · first 8 of ${cols} columns` : ""}
        {cut ? " · open in Sheets to edit everything" : ""}
      </p>
    </div>
  );
}

/** The body of a file preview dialog, chosen by file type. */
const TEXT_PREVIEW_INITIAL = 1800;
const TEXT_PREVIEW_MAX = 50000;

export function FilePreview({ item, image, onOpenApp, onDownload }: { item: Item; image?: AttachmentImageState; onOpenApp?: () => void; onDownload?: () => void }) {
  const kind = kindOf(item);
  const [csvText, setCsvText] = useState<string | null>(null);
  const [mdText, setMdText] = useState<string | null>(null);
  const [mdTotalLen, setMdTotalLen] = useState(0);
  const [showFullText, setShowFullText] = useState(false);
  const [error, setError] = useState<AttachmentFailure | null>(null);
  const [url, setUrl] = useState("");
  const [attempt, setAttempt] = useState(0);
  const d = item.data;
  useEffect(() => {
    let live = true;
    setError(null);
    setCsvText(null);
    setMdText(null);
    setMdTotalLen(0);
    setShowFullText(false);
    setUrl("");
    if (!isFile(item)) return;
    const onFail = (e: unknown) => live && setError(describeAttachmentError(e));
    if (kind === "csv") {
      bytes(item).then((b) => live && setCsvText(new TextDecoder().decode(b)), onFail);
    } else if (kind === "markdown" && !item.data.mime?.startsWith("image/")) {
      bytes(item).then((b) => {
        if (!live) return;
        const decoded = new TextDecoder().decode(b);
        setMdTotalLen(decoded.length);
        setMdText(decoded.slice(0, TEXT_PREVIEW_MAX));
      }, onFail);
    } else if (kind === "audio" || kind === "video") {
      bytes(item).then(
        (b) => {
          if (!live) return;
          const href = URL.createObjectURL(new Blob([b as BlobPart], { type: d.mime || (kind === "audio" ? "audio/*" : "video/*") }));
          setUrl(href);
        },
        onFail,
      );
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.version, kind, attempt]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  if (kind === "image") {
    if (image?.url) return <img className="file-preview-img" src={image.url} alt={d.name} />;
    if (image?.failed) return <AttachmentErrorNotice failure={image.failed} onRetry={image.retry} onDownload={onDownload} />;
    return <p className="preview-note">Decrypting image…</p>;
  }
  if (error) return <AttachmentErrorNotice failure={error} onRetry={() => setAttempt((n) => n + 1)} onDownload={onDownload} />;
  if (kind === "csv") {
    if (csvText === null) return <p className="preview-note">Reading the table…</p>;
    return <CsvPreview text={csvText} />;
  }
  if (kind === "pdf")
    return (
      <Suspense fallback={<p className="preview-note">Opening PDF…</p>}>
        <PdfPreview id={item.id} rec={{ type: "file", name: d.name, mime: d.mime ?? "application/pdf", size: d.size ?? 0, created: d.created, data: "", fromDrive: item.source }} height={400} />
      </Suspense>
    );
  if (kind === "audio") return url ? <audio controls src={url} className="file-preview-media" /> : <p className="preview-note">Decrypting audio…</p>;
  if (kind === "video") return url ? <video controls src={url} className="file-preview-media" /> : <p className="preview-note">Decrypting video…</p>;
  if (kind === "markdown") {
    if (mdText === null) return <p className="preview-note">Reading…</p>;
    const truncated = mdTotalLen > TEXT_PREVIEW_INITIAL;
    const cappedAtMax = mdTotalLen > TEXT_PREVIEW_MAX;
    const displayed = showFullText ? mdText : mdText.slice(0, TEXT_PREVIEW_INITIAL);
    return (
      <div className="file-text-wrap">
        <pre className="file-text-preview">{displayed}</pre>
        {truncated && (
          <div className="preview-truncate-bar">
            <span className="preview-note">
              {showFullText
                ? cappedAtMax
                  ? `Showing first ${TEXT_PREVIEW_MAX.toLocaleString()} of ${mdTotalLen.toLocaleString()} characters · download to view all`
                  : `Showing all ${mdTotalLen.toLocaleString()} characters`
                : `Showing first ${TEXT_PREVIEW_INITIAL.toLocaleString()} of ${mdTotalLen.toLocaleString()} characters`}
            </span>
            <button type="button" className="preview-toggle-btn" onClick={() => setShowFullText((v) => !v)}>
              {showFullText ? "Show less" : "Show full text"}
            </button>
          </div>
        )}
      </div>
    );
  }
  if (isFile(item) && onOpenApp) return <p className="preview-note">Open an editable copy in its workspace app. The original file stays unchanged.</p>;
  if (kind === "docs") return <pre className="file-text-preview">{excerpt(docText(d), 900) || "Empty document"}</pre>;
  if (kind === "sheets") return <SheetThumb data={d} version={item.version} className="sheet-thumb-lg" />;
  if (kind === "folder") return <p className="preview-note">Folder · {item.data.name}</p>;
  return (
    <p className="preview-note">
      No preview for this file type. {onOpenApp ? "Open it in its app or download a copy." : "Download a copy to open it."}
    </p>
  );
}

/** Single consistent chevron icon used for all down/right/up/left indicators across Drive, Docs, and Sheets. */
export function ChevronIcon({
  dir = "down",
  size = 12,
  className,
}: {
  dir?: "down" | "right" | "up" | "left";
  size?: number;
  className?: string;
}) {
  const d =
    dir === "right"
      ? "M4.5 2.5 8 6l-3.5 3.5"
      : dir === "up"
        ? "M2.5 7.5 6 4l3.5 3.5"
        : dir === "left"
          ? "M7.5 2.5 4 6l3.5 3.5"
          : "M2.5 4.5 6 8l3.5-3.5";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ? `suite-chevron ${className}` : "suite-chevron"}
    >
      <path d={d} />
    </svg>
  );
}
