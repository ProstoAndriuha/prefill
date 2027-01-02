import { Suspense, useEffect, useMemo, useState } from "react";
import { bytes, describeAttachmentError, isFile, type AttachmentFailure, type Item } from "./storage";
import { parseCSV } from "./grid";
import { type AttachmentImageState, AttachmentErrorNotice } from "./bits.attachments.tsx";
import { kindOf, PdfPreview } from "./bits.glyphs.tsx";
import { excerpt, docText } from "./bits.text.tsx";
import { SheetThumb } from "./bits.sheets.tsx";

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
  const rotation = { down: 0, right: -90, up: 180, left: 90 }[dir];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ? `suite-chevron ${className}` : "suite-chevron"}
    >
      <path d="M6 9l6 6 6-6" transform={rotation ? `rotate(${rotation} 12 12)` : undefined} />
    </svg>
  );
}
