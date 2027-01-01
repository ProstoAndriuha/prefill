import { lazy } from "react";
import { fileKind } from "../notes/files";
import { isFile, type Item } from "./storage";
import { workspaceFileType } from "./import-formats";

export const PdfPreview = lazy(() => import("../screens/PdfPreview"));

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
