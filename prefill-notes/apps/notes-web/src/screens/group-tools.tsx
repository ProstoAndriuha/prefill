import type {LibraryView} from "./Library";
import { lazy } from "react";
import { type MenuItem } from "../ContextMenu";
import { Icon, type IconName } from "../icons";

import { type Folder } from "../notes/tree";
import type { Entry, FileRec, Page, Picture } from "../notes/types";
import { type Action, type Edge, type Workspace } from "../notes/workspace";

import type { Doc } from "../notes/draw";
import { isCanvas } from "../notes/page";

import { DrawingThumb, PageGlyph, excerptOf, whenLabel } from "./PageBits";

export const PdfReader = lazy(() => import("./PdfReader").then((m) => ({ default: m.PdfReader })));

export type GroupCtx = {
  library: (view: LibraryView) => void;
  search: () => void;
  ws: Workspace;
  dispatch: (a: Action) => void;
  pages: Map<string, Entry<Page>>;
  folders: Folder[];
  onEdit: (id: string, patch: Partial<Pick<Page, "title" | "body" | "notebook" | "icon" | "paper" | "font" | "starred">>) => void;
  onNewPage: () => void;
  onNewCanvas: () => void;
  /** A drawing made from inside a text page: created, not opened. */
  createDrawing: () => string;
  /** A page made by a [[link]] to something that doesn't exist yet. */
  createPage: (title: string) => string;
  /** Files dropped on an empty pane or a PDF: PDFs and text files become pages. */
  onImportFiles: (files: File[]) => void;
  images: Map<string, Entry<Picture>>;
  exportDrawing: (doc: Doc, save: (svg: string) => void) => void;
  saveImage: (dataUrl: string) => Promise<string | null>;
  files: Map<string, Entry<FileRec>>;
  saveFile: (f: File) => Promise<string | null>;
  onOpenPdf: (fileId: string) => void;
  onReveal: (page: string) => void;
  onExport: (page: Entry<Page>) => void;
  pageActions?: MenuItem[];
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  /** Phone layout: one pane, a back button instead of tabs. */
  phone?: boolean;
  onBack?: () => void;
  /** Distraction-free writing: sidebar, tabs and status bar step aside. */
  focusMode?: boolean;
  onToggleFocus?: () => void;
};

export type Zone = Edge | "center";

export function zoneAt(e: { clientX: number; clientY: number }, r: DOMRect): Zone {
  const d: [number, Edge][] = [
    [(e.clientX - r.left) / r.width, "left"],
    [1 - (e.clientX - r.left) / r.width, "right"],
    [(e.clientY - r.top) / r.height, "top"],
    [1 - (e.clientY - r.top) / r.height, "bottom"],
  ];
  const [m, edge] = d.reduce((a, b) => (b[0] < a[0] ? b : a));
  return m > 0.27 ? "center" : edge;
}

export const ZONE_BOX: Record<Zone, string> = {
  center: "inset-0",
  left: "inset-y-0 left-0 w-1/2",
  right: "inset-y-0 right-0 w-1/2",
  top: "inset-x-0 top-0 h-1/2",
  bottom: "inset-x-0 bottom-0 h-1/2",
};

export function BarButton({ icon, label, onClick, disabled }: { icon: IconName; label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="notch-sm grid size-7 shrink-0 place-items-center pointer-coarse:size-10 text-muted hover:bg-ink hover:text-paper disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-muted">
      <Icon name={icon} />
    </button>
  );
}

export function HomeStart({ ctx }: { ctx: GroupCtx }) {
  const recent = [...ctx.pages.values()].sort((a, b) => b.data.updated - a.data.updated).slice(0, 3);
  const newRow = (
    <div className="flex flex-wrap justify-center gap-2 text-ink">
      <button className="action primary min-h-9 px-4" onClick={ctx.onNewPage}>
        Blank note
      </button>
      <button className="action min-h-9 px-4" onClick={ctx.onNewCanvas}>
        New drawing
      </button>
      <button className="action min-h-9 px-4" onClick={() => ctx.library("New")}>
        Templates &amp; import
      </button>
    </div>
  );
  if (!recent.length) {
    return (
      <div className="notes-welcome relative flex h-full min-h-[520px] items-center justify-center overflow-hidden px-6 py-12 text-muted">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-80 [background-image:radial-gradient(var(--color-hair)_1px,transparent_1.2px)] [background-size:16px_16px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_74%)]"
        />
        <div className="relative flex w-full max-w-[540px] flex-col items-center text-center">
          <span className="welcome-symbol" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>
          </span>
          <p className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Notes · a fresh page</p>
          <h2 className="text-[28px] font-semibold leading-[1.1] tracking-[-0.035em] text-ink max-md:text-[24px]">What would you like to create?</h2>
          <p className="mt-3 max-w-[400px] text-[14.5px] leading-[1.65] text-muted">
            Start with a blank note, sketch it out on a drawing, or bring in a PDF. Everything stays encrypted in this browser.
          </p>
          <div className="mt-6">{newRow}</div>
        </div>
      </div>
    );
  }
  const folderName = (id: string) => ctx.folders.find((f) => f.id === id)?.data.name;
  return (
    <div className="relative flex min-h-full items-start justify-center overflow-hidden px-5 py-10 text-muted sm:px-8 sm:py-14">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-70 [background-image:radial-gradient(var(--color-hair)_1px,transparent_1.2px)] [background-size:16px_16px] [mask-image:radial-gradient(ellipse_at_top,black,transparent_75%)]"
      />
      <div className="relative flex w-full max-w-[860px] flex-col text-ink">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="mb-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Notes · your desk</p>
            <h2 className="text-[26px] font-semibold leading-[1.1] tracking-[-0.03em] max-md:text-[22px]">Continue where you left off</h2>
          </div>
          <button className="text-[13px] text-muted underline decoration-hair decoration-2 underline-offset-4 hover:text-ink hover:decoration-ink" onClick={() => ctx.library("Recently opened")}>
            All pages
          </button>
        </div>
        <div className="continue-grid">
          {recent.map((p) => (
            <button
              key={p.id}
              type="button"
              className="continue-card"
              data-kind={isCanvas(p.data) ? "canvas" : "text"}
              onClick={() => dispatchOpen(ctx, p.id)}
              title={p.data.title || "Untitled"}
            >
              <span className="flex items-center gap-2">
                <PageGlyph page={p.data} size={16} />
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{p.data.title || "Untitled"}</span>
                {p.data.starred && <span aria-hidden className="text-[12px]">★</span>}
              </span>
              <span className="cc-preview">
                {isCanvas(p.data) ? <DrawingThumb page={p.data} images={ctx.images} /> : excerptOf(p.data, 140) || "Empty page"}
              </span>
              <span className="flex items-center gap-2 font-mono text-[10.5px] text-muted">
                <span className="truncate">{folderName(p.data.notebook) ?? "Top level"}</span>
                <span className="ml-auto shrink-0">{whenLabel(p.data.updated)}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="mt-7 flex flex-col items-center gap-2 border-t border-hair pt-6 text-center">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted">Start something new</p>
          {newRow}
        </div>
      </div>
    </div>
  );
}

export function dispatchOpen(ctx: GroupCtx, id: string) {
  ctx.dispatch({ type: "open", page: id });
}

export function flat(w: Workspace): string[] {
  const out: string[] = [];
  const walk = (n: Workspace["root"]) => (n.kind === "leaf" ? out.push(n.id) : n.children.forEach(walk));
  walk(w.root);
  return out;
}
