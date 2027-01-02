import { lazy, Suspense, type CSSProperties, type ReactNode } from "react";

import { type IconName } from "../icons";
import * as D from "../notes/draw";
import type { Doc, Pt, Rect, View } from "../notes/draw";

import type { Entry, FileRec, Page, Picture } from "../notes/types";

import { useFileUrl } from "./FileView";

export const PdfPreview = lazy(() => import("./PdfPreview"));

export type Tool = "select" | "hand" | "rect" | "diamond" | "ellipse" | "arrow" | "line" | "pen" | "text" | "sticky" | "image" | "eraser";

export type Corner = "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w";

export type Drag =
  | { kind: "pan"; sx: number; sy: number; view: View }
  | { kind: "move"; base: Doc; ids: string[]; start: Pt; lead: Rect; moved: boolean }
  | { kind: "marquee"; start: Pt; keep: string[] }
  | { kind: "resize"; base: Doc; id: string; corner: Corner; rect: Rect }
  | { kind: "end"; base: Doc; id: string; which: "a" | "b" }
  | { kind: "make"; tool: "rect" | "diamond" | "ellipse" | "sticky"; start: Pt }
  | { kind: "arrow"; start: D.End; head: boolean }
  | { kind: "pen"; pts: Pt[] }
  | { kind: "erase"; hit: Set<string> };

export const TOOLS: { tool: Tool; icon: IconName; key: string; label: string }[] = [
  { tool: "select", icon: "cursor", key: "V", label: "Select" },
  { tool: "hand", icon: "hand", key: "H", label: "Pan" },
  { tool: "rect", icon: "rect", key: "R", label: "Rectangle" },
  { tool: "diamond", icon: "diamond", key: "D", label: "Diamond" },
  { tool: "ellipse", icon: "ellipse", key: "O", label: "Ellipse" },
  { tool: "arrow", icon: "arrow", key: "A", label: "Arrow" },
  { tool: "line", icon: "line", key: "L", label: "Line" },
  { tool: "pen", icon: "pen", key: "P", label: "Pen" },
  { tool: "text", icon: "type", key: "T", label: "Text" },
  { tool: "sticky", icon: "sticky", key: "S", label: "Sticky note" },
  { tool: "image", icon: "image", key: "I", label: "Image" },
  { tool: "eraser", icon: "eraser", key: "E", label: "Eraser" },
];

export const KEY_TOOL = Object.fromEntries(TOOLS.map((t) => [`Key${t.key}`, t.tool])) as Record<string, Tool>;

export const HISTORY = 100;

export const INK = "var(--color-ink)";

export const PAPER = "var(--color-paper)";

export const ACCENT = "var(--color-accent)";

export const ISLAND = "rounded-xl border border-hair bg-paper";

export const LIFT = "0 1px 2px rgba(0,0,0,.06), 0 4px 12px rgba(0,0,0,.08), 0 12px 32px rgba(0,0,0,.08)";

export const CURSOR: Record<Corner, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };

export const CLIP_KEY = "prefill-notes-clip";

export let ctx2d: CanvasRenderingContext2D | null | undefined;

export const measure: D.Measure = (text, size, bold) => {
  if (ctx2d === undefined) ctx2d = document.createElement("canvas").getContext("2d");
  if (!ctx2d) return D.estimate(text, size, bold);
  ctx2d.font = `${bold ? 700 : 400} ${size}px system-ui, sans-serif`;
  const lines = text.split("\n");
  return { w: Math.max(...lines.map((l) => ctx2d!.measureText(l).width), 1), h: lines.length * size * 1.35 };
};

export async function readImage(file: File): Promise<{ url: string; w: number; h: number } | null> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") return null;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return null;
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  let url = c.toDataURL("image/webp", 0.92);
  if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", 0.88);
  return { url, w: c.width, h: c.height };
}

export async function toPng(svg: string): Promise<Blob | null> {
  const img = new Image();
  await new Promise<void>((ok, bad) => Object.assign(img, { onload: () => ok(), onerror: bad, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }));
  const c = document.createElement("canvas");
  c.width = img.naturalWidth * 2;
  c.height = img.naturalHeight * 2;
  const g = c.getContext("2d")!;
  g.scale(2, 2);
  g.drawImage(img, 0, 0);
  return new Promise((ok) => c.toBlob(ok, "image/png"));
}

export const newId = () => crypto.randomUUID();

export const sizeCss = (r: Rect): CSSProperties => ({ left: r.x, top: r.y, width: r.w, height: r.h });

export const normRect = (a: Pt, b: Pt): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

export function Btn({ on, label, onClick, children, disabled, small, hint }: { on?: boolean; label: string; onClick: () => void; children: ReactNode; disabled?: boolean; small?: boolean; hint?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      disabled={disabled}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClick}
      className={`relative grid shrink-0 place-items-center rounded-lg transition-colors duration-100 ${small ? "size-7" : "size-9"} ${on ? "text-paper bg-ink" : "text-ink hover:bg-hair/60 active:bg-hair"} disabled:opacity-30 disabled:hover:bg-transparent`}
    >
      {children}
      {hint && (
        <span aria-hidden className="pointer-events-none absolute right-[3px] bottom-[1px] font-mono text-[8px] leading-none opacity-45">
          {hint}
        </span>
      )}
    </button>
  );
}

export function Swatch({ color, on, label, onClick, tint }: { color?: string; on: boolean; label: string; onClick: () => void; tint?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onClick}
      className={`grid size-7 place-items-center rounded-lg ${on ? "bg-[color-mix(in_srgb,var(--color-ink)_12%,transparent)] outline outline-2 -outline-offset-2 outline-ink" : "hover:bg-hair/60"}`}
    >
      <span
        className="block size-[18px] rounded-[5px]"
        style={{
          background: color ?? (tint ? "transparent" : INK),
          border: color ? "1px solid rgba(0,0,0,0.2)" : tint ? `1px dashed color-mix(in srgb, ${INK} 55%, transparent)` : `1px solid ${INK}`,
        }}
      />
    </button>
  );
}

export type Props = {
  page: Entry<Page>;
  onChange: (patch: Partial<Pick<Page, "title" | "body">>) => void;
  images: Map<string, Entry<Picture>>;
  exportDrawing: (doc: Doc, save: (svg: string) => void) => void;
  /** Store a picture; null when it couldn't be. */
  saveImage: (dataUrl: string) => Promise<string | null>;
  files: Map<string, Entry<FileRec>>;
  /** Store any file as a record; null when it is empty or too big. */
  saveFile: (f: File) => Promise<string | null>;
  onOpenPdf: (fileId: string) => void;
  /** Text pages that show this drawing, and a way to open one. */
  usedIn: Entry<Page>[];
  onOpenPage: (id: string) => void;
};

export function CardMedia({ id, rec, kind, onOpenPdf }: { id: string; rec: FileRec; kind: string; onOpenPdf: (id: string) => void }) {
  const url = useFileUrl(id, kind === "pdf" ? undefined : rec);
  if (kind === "pdf")
    return (
      <Suspense fallback={null}>
        <PdfPreview id={id} rec={rec} onOpen={onOpenPdf} />
      </Suspense>
    );
  if (!url) return <span className="grid h-full place-items-center font-mono text-[11px] text-muted">Opening…</span>;
  if (kind === "image") return <img src={url} alt="" draggable={false} className="size-full object-contain" />;
  if (kind === "video") return <video src={url} controls preload="metadata" className="size-full bg-black object-contain" />;
  return <audio src={url} controls preload="metadata" className="w-full" />;
}

export function Minimap({ doc, view, size, measure, onJump }: { doc: Doc; view: View; size: { width: number; height: number }; measure: D.Measure; onJump: (p: Pt) => void }) {
  const W = 160, H = 100;
  const b = D.contentBounds(doc, undefined, measure);
  if (!b) return null;
  const vx = -view.x / view.k, vy = -view.y / view.k, vw = size.width / view.k, vh = size.height / view.k;
  const x0 = Math.min(b.x, vx), y0 = Math.min(b.y, vy);
  const x1 = Math.max(b.x + b.w, vx + vw), y1 = Math.max(b.y + b.h, vy + vh);
  const s = Math.min(W / (x1 - x0), H / (y1 - y0));
  const ox = (W - (x1 - x0) * s) / 2, oy = (H - (y1 - y0) * s) / 2;
  const at = (x: number, y: number) => ({ x: ox + (x - x0) * s, y: oy + (y - y0) * s });
  const count = doc.els.length;
  return (
    <div data-ui className="absolute right-3 bottom-3 hidden sm:block" onPointerDown={(e) => e.stopPropagation()}>
      <div className={`p-1 ${ISLAND}`} style={{ boxShadow: LIFT }}>
        <svg
          width={W}
          height={H}
          role="img"
          aria-label={`Map of the drawing. ${count} ${count === 1 ? "shape" : "shapes"}. Click to move there.`}
          className="block cursor-pointer"
          onPointerDown={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onJump({ x: x0 + (e.clientX - r.left - ox) / s, y: y0 + (e.clientY - r.top - oy) / s });
          }}
        >
          {doc.els.map((e) => {
            const r = D.contentBounds(doc, [e.id], measure);
            if (!r) return null;
            const p = at(r.x, r.y);
            return <rect key={e.id} x={p.x} y={p.y} width={Math.max(1.5, r.w * s)} height={Math.max(1.5, r.h * s)} fill="currentColor" opacity={0.55} />;
          })}
          <rect x={at(vx, vy).x} y={at(vx, vy).y} width={vw * s} height={vh * s} fill="none" stroke="currentColor" strokeWidth={1.5} />
        </svg>
        <p className="m-0 mt-0.5 text-right font-mono text-[10px] text-muted">
          {count} {count === 1 ? "shape" : "shapes"}
        </p>
      </div>
    </div>
  );
}
