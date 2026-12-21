import {Glyph} from "./Glyph";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { useContextMenu } from "../ContextMenu";
import { Icon, type IconName } from "../icons";
import * as D from "../notes/draw";
import type { Arrow, Box, Doc, El, Label, Pt, Rect, Shape, View } from "../notes/draw";
import { download, fileName } from "../notes/text";
import type { Entry, FileRec, Page, Picture } from "../notes/types";
import { fileKind } from "../notes/files";
import { formatBytes } from "../format";
import { FileLightbox, useFileUrl } from "./FileView";
const PdfPreview = lazy(() => import("./PdfPreview"));

type Tool = "select" | "hand" | "rect" | "diamond" | "ellipse" | "arrow" | "line" | "pen" | "text" | "sticky" | "image" | "eraser";
type Corner = "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w";
type Drag =
  | { kind: "pan"; sx: number; sy: number; view: View }
  | { kind: "move"; base: Doc; ids: string[]; start: Pt; lead: Rect; moved: boolean }
  | { kind: "marquee"; start: Pt; keep: string[] }
  | { kind: "resize"; base: Doc; id: string; corner: Corner; rect: Rect }
  | { kind: "end"; base: Doc; id: string; which: "a" | "b" }
  | { kind: "make"; tool: "rect" | "diamond" | "ellipse" | "sticky"; start: Pt }
  | { kind: "arrow"; start: D.End; head: boolean }
  | { kind: "pen"; pts: Pt[] }
  | { kind: "erase"; hit: Set<string> };

const TOOLS: { tool: Tool; icon: IconName; key: string; label: string }[] = [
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
const KEY_TOOL = Object.fromEntries(TOOLS.map((t) => [`Key${t.key}`, t.tool])) as Record<string, Tool>;
const HISTORY = 100;
const INK = "var(--color-ink)";
const PAPER = "var(--color-paper)";
const ACCENT = "var(--color-accent)";
/** The floating panels: a soft lift off the board, not a hard offset. */
const ISLAND = "rounded-xl border border-hair bg-paper";
const LIFT = "0 1px 2px rgba(0,0,0,.06), 0 4px 12px rgba(0,0,0,.08), 0 12px 32px rgba(0,0,0,.08)";
const CURSOR: Record<Corner, string> = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };
const CLIP_KEY = "prefill-notes-clip";

let ctx2d: CanvasRenderingContext2D | null | undefined;
/** Real text widths for hit testing, from an offscreen canvas. */
const measure: D.Measure = (text, size, bold) => {
  if (ctx2d === undefined) ctx2d = document.createElement("canvas").getContext("2d");
  if (!ctx2d) return D.estimate(text, size, bold);
  ctx2d.font = `${bold ? 700 : 400} ${size}px system-ui, sans-serif`;
  const lines = text.split("\n");
  return { w: Math.max(...lines.map((l) => ctx2d!.measureText(l).width), 1), h: lines.length * size * 1.35 };
};

/** A picked image as a data URL: scaled down only when it is huge, never capped by a storage rule. */
async function readImage(file: File): Promise<{ url: string; w: number; h: number } | null> {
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

/** The drawing as a PNG, drawn from its SVG at 2x. */
async function toPng(svg: string): Promise<Blob | null> {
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

const newId = () => crypto.randomUUID();
const sizeCss = (r: Rect): CSSProperties => ({ left: r.x, top: r.y, width: r.w, height: r.h });
const normRect = (a: Pt, b: Pt): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

function Btn({ on, label, onClick, children, disabled, small, hint }: { on?: boolean; label: string; onClick: () => void; children: ReactNode; disabled?: boolean; small?: boolean; hint?: string }) {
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

function Swatch({ color, on, label, onClick, tint }: { color?: string; on: boolean; label: string; onClick: () => void; tint?: boolean }) {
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

type Props = {
  page: Entry<Page>;
  onChange: (patch: Partial<Pick<Page, "title" | "body">>) => void;
  images: Map<string, Entry<Picture>>;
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

/** The inside of an embedded file card. */
function CardMedia({ id, rec, kind, onOpenPdf }: { id: string; rec: FileRec; kind: string; onOpenPdf: (id: string) => void }) {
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

/** A small map of everything on the board, with the part in view outlined. Click to go there. */
function Minimap({ doc, view, size, measure, onJump }: { doc: Doc; view: View; size: { width: number; height: number }; measure: D.Measure; onJump: (p: Pt) => void }) {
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

export function Canvas({ page, onChange, images, saveImage, files: stored, saveFile, onOpenPdf, usedIn, onOpenPage }: Props) {
  const { body } = page.data;
  const root = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const anyFiles = useRef<HTMLInputElement>(null);
  const cm = useContextMenu();
  const viewKey = `prefill-notes-view:${page.id}`;

  const [doc, setDoc] = useState<Doc>(() => D.parse(body));
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [tool, setTool] = useState<Tool>("select");
  const [keepTool, setKeepTool] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [draft, setDraft] = useState<El | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [erasing, setErasing] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [hist, setHist] = useState({ undo: 0, redo: 0 });
  const [space, setSpace] = useState(false);
  const [ready, setReady] = useState(false);
  const [snapOn, setSnapOn] = useState(true);
  const [defaults, setDefaults] = useState<{ color?: string; fill?: string; weight?: D.Weight }>({});

  const undo = useRef<Doc[]>([]);
  const redo = useRef<Doc[]>([]);
  const drag = useRef<Drag | null>(null);
  // touch: every finger on the board, and a two-finger pinch (zoom and pan together)
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; mx: number; my: number; view: View } | null>(null);
  const emitted = useRef(body);
  const docRef = useRef(doc);
  docRef.current = doc;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const pointer = useRef<Pt | null>(null);

  const snap = (n: number) => (snapOn ? D.snap(n) : Math.round(n));

  // A change that came from another device replaces the drawing.
  useEffect(() => {
    if (body === emitted.current) return;
    emitted.current = body;
    setDoc(D.parse(body));
    setSel([]);
  }, [body]);

  // First layout: restore this page's view, or fit the drawing.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    let saved: View | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(viewKey) ?? "null");
    } catch {}
    const ok = saved && [saved.x, saved.y, saved.k].every(Number.isFinite);
    setView(ok ? saved! : D.fitView(D.contentBounds(docRef.current, undefined, measure), el.clientWidth, el.clientHeight, 80, 1));
    setReady(true);
    root.current?.focus({ preventScroll: true });
  }, [viewKey]);
  useEffect(() => {
    if (ready) sessionStorage.setItem(viewKey, JSON.stringify(view));
  }, [view, ready, viewKey]);

  // Wheel: scroll pans, pinch or ctrl/cmd + wheel zooms toward the pointer.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const scale = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) setView((v) => D.zoomAt(v, v.k * Math.exp((-e.deltaY * scale) / 240), e.clientX - r.left, e.clientY - r.top));
      else setView((v) => ({ ...v, x: v.x - e.deltaX * scale, y: v.y - e.deltaY * scale }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // ── changing the drawing

  function emit(next: Doc) {
    const text = D.serialize(next);
    emitted.current = text;
    onChangeRef.current({ body: text });
  }

  /** Replace the drawing and record it for undo. `prev` is what to undo back to. */
  function commit(next: Doc, prev: Doc = docRef.current) {
    if (next === prev) return;
    setNotice("");
    undo.current = [...undo.current.slice(-(HISTORY - 1)), prev];
    redo.current = [];
    setHist({ undo: undo.current.length, redo: 0 });
    setDoc(next);
    emit(next);
  }

  function travel(from: React.MutableRefObject<Doc[]>, to: React.MutableRefObject<Doc[]>) {
    const target = from.current.pop();
    if (!target) return;
    to.current.push(docRef.current);
    setDoc(target);
    emit(target);
    setSel((s) => s.filter((id) => target.els.some((e) => e.id === id)));
    setHist({ undo: undo.current.length, redo: redo.current.length });
  }
  const doUndo = () => travel(undo, redo);
  const doRedo = () => travel(redo, undo);

  const selected = doc.els.filter((e) => sel.includes(e.id));
  const only = selected.length === 1 ? selected[0] : null;
  const pick = (ids: string[]) => setSel(D.withGroups(docRef.current, ids));

  function deleteSel() {
    if (!sel.length) return;
    commit(D.remove(doc, sel));
    setSel([]);
  }
  function duplicateSel() {
    if (!sel.length) return;
    const { doc: next, ids } = D.duplicate(doc, sel, newId);
    commit(next);
    setSel(ids);
  }
  const reorderSel = (to: "front" | "back") => sel.length && commit(D.reorder(doc, sel, to));

  function copySel(cut = false) {
    if (!sel.length) return;
    sessionStorage.setItem(CLIP_KEY, JSON.stringify(doc.els.filter((e) => sel.includes(e.id))));
    if (cut) deleteSel();
  }
  function pasteClip(): boolean {
    let els: El[] = [];
    try {
      els = D.parse(`{"els":${sessionStorage.getItem(CLIP_KEY) ?? "[]"}}`).els;
    } catch {}
    if (!els.length) return false;
    const temp: Doc = { v: 1, els };
    const { doc: dup, ids } = D.duplicate(temp, els.map((e) => e.id), newId, 0);
    const fresh = dup.els.filter((e) => ids.includes(e.id));
    // land them at the pointer when it is over the board, else a little off from where they were
    const at = pointer.current;
    const b = D.contentBounds({ v: 1, els: fresh }, undefined, measure)!;
    const delta = at ? { x: snap(at.x - b.x), y: snap(at.y - b.y) } : { x: 16, y: 16 };
    const moved = D.move({ v: 1, els: fresh }, ids, delta.x, delta.y);
    commit({ ...doc, els: [...doc.els, ...moved.els] });
    setSel(ids);
    setTool("select");
    return true;
  }

  /** Style what is selected, and remember colour, fill and width for what is drawn next. */
  function style(patch: Record<string, unknown>) {
    const { color, fill, weight } = patch as typeof defaults;
    if ("color" in patch || "fill" in patch || "weight" in patch) setDefaults((d) => ({ ...d, ...("color" in patch ? { color } : {}), ...("fill" in patch ? { fill } : {}), ...("weight" in patch ? { weight } : {}) }));
    if (sel.length) commit(D.restyle(doc, sel, patch));
  }
  const groupSel = () => sel.length > 1 && commit(D.group(doc, sel, newId()));
  const ungroupSel = () => commit(D.ungroup(doc, sel));
  const lockSel = (locked: boolean) => {
    commit(D.restyle(doc, sel, { locked }));
    if (locked) setSel([]);
  };

  function startEdit(id: string) {
    const e = D.byId(doc, id);
    if (!e) return;
    const text = e.t === "box" ? (e.sub ? `${e.title}\n${e.sub}` : e.title) : e.t === "sticky" || e.t === "text" ? e.text : e.t === "arrow" ? e.label : null;
    if (text === null) return;
    setSel([id]);
    setEdit({ id, text });
  }

  function finishEdit(save = true) {
    const cur = edit;
    setEdit(null);
    root.current?.focus({ preventScroll: true });
    if (!cur) return;
    const e = D.byId(doc, cur.id);
    if (!e) return;
    const t = cur.text;
    if (e.t === "text" && (!save || !t.trim())) {
      if (e.text || save) commit(D.remove(doc, [e.id]));
      setSel([]);
      return;
    }
    if (!save) return;
    if (e.t === "box") {
      const [title, ...rest] = t.split("\n");
      commit(D.update<Box>(doc, e.id, { title, sub: rest.join("\n") }));
    } else if (e.t === "sticky" || e.t === "text") commit(D.update(doc, e.id, { text: t } as Partial<El>));
    else if (e.t === "arrow") commit(D.update<Arrow>(doc, e.id, { label: t }));
  }

  async function addImages(list: FileList | File[], at?: Pt) {
    const made: El[] = [];
    let unsaved = 0;
    let n = 0;
    for (const f of Array.from(list)) {
      const img = await readImage(f);
      if (!img) continue;
      const k = Math.min(1, 360 / Math.max(img.w, img.h));
      const c = at ?? centre();
      const blob = await saveImage(img.url);
      if (!blob) {
        unsaved++;
        continue;
      }
      const el: El = { t: "image", id: newId(), blob, x: snap(c.x - (img.w * k) / 2 + n * 16), y: snap(c.y - (img.h * k) / 2 + n * 16), w: Math.round(img.w * k), h: Math.round(img.h * k) };
      made.push(el);
      n++;
    }
    if (made.length) {
      // Added to the drawing as it is now: it may have changed while the pictures uploaded.
      commit(made.reduce(D.add, docRef.current), docRef.current);
      setSel(made.map((e) => e.id));
      setTool("select");
    }
    if (unsaved) setNotice(`${unsaved === 1 ? "That picture" : "Those pictures"} couldn't be saved. Check your connection and storage.`);
    else if (!made.length && list.length) setNotice("Only PNG, JPEG, WebP and GIF images can be added.");
  }

  /** Anything dropped or picked: pictures become pictures, other files become cards that open them. */
  async function addAny(list: FileList | File[], at?: Pt) {
    const all = Array.from(list);
    const pics = all.filter((f) => /^image\/(png|jpeg|webp|gif)$/.test(f.type));
    const rest = all.filter((f) => !pics.includes(f));
    if (pics.length) await addImages(pics, at);
    const made: El[] = [];
    let tooBig = 0;
    for (const f of rest) {
      const blob = await saveFile(f);
      if (!blob) {
        tooBig++;
        continue;
      }
      const c = at ?? centre();
      const n = made.length;
      // pictures, video, sound and PDFs open up in place; any card can be turned into a link from its menu
      const kind = fileKind(f.type, f.name);
      const size = kind === "other" ? { w: 240, h: 32 } : kind === "audio" ? { w: 320, h: 80 } : kind === "pdf" ? { w: 360, h: 460 } : { w: 360, h: 260 };
      const el: El = { t: "file", id: newId(), blob, name: f.name, mime: f.type, x: snap(c.x - size.w / 2 + n * 24), y: snap(c.y - size.h / 2 + n * 80), ...size, ...(kind === "other" ? {} : { embed: true }) };
      made.push(el);
    }
    if (made.length) {
      commit(made.reduce(D.add, docRef.current), docRef.current);
      setSel(made.map((e) => e.id));
      setTool("select");
    }
    if (tooBig) setNotice(`${tooBig === 1 ? "That file" : "Those files"} couldn't be added: empty, too large, or out of storage.`);
  }

  const imageUrl = (blob: string) => images.get(blob)?.data.data;
  async function exportAs(kind: "png" | "svg") {
    const base = fileName(page.data.title || "drawing");
    const svg = D.toSvg(doc, 24, imageUrl);
    if (kind === "svg") return download(`${base}.svg`, svg, "image/svg+xml");
    const blob = await toPng(svg).catch(() => null);
    if (!blob) return setNotice("Couldn't make a PNG of this drawing.");
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: `${base}.png` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── view helpers

  const rectOfView = () => root.current?.getBoundingClientRect() ?? ({ left: 0, top: 0, width: 800, height: 600 } as DOMRect);
  function toCanvas(e: { clientX: number; clientY: number }): Pt {
    const r = rectOfView();
    return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k };
  }
  function centre(): Pt {
    const r = rectOfView();
    return { x: (r.width / 2 - view.x) / view.k, y: (r.height / 2 - view.y) / view.k };
  }
  const zoomBy = (f: number) => {
    const r = rectOfView();
    setView((v) => D.zoomAt(v, v.k * f, r.width / 2, r.height / 2));
  };
  const fit = (ids?: string[]) => {
    const r = rectOfView();
    setView(D.fitView(D.contentBounds(doc, ids?.length ? ids : undefined, measure), r.width, r.height, 80, ids?.length ? 2 : 1));
  };
  const done = () => !keepTool && setTool("select");

  // ── pointer

  const grab = 7 / view.k;
  const look = (e: { color?: string; weight?: D.Weight }) => ({ ...(defaults.color ? { color: defaults.color } : {}), ...(defaults.weight && defaults.weight !== 2 ? { weight: defaults.weight } : {}), ...e });

  function startPinch() {
    const [a, b] = [...fingers.current.values()];
    const r = rectOfView();
    pinch.current = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, view };
    // a second finger turns whatever the first one started into a pinch
    drag.current = null;
    setDraft(null);
    setErasing(new Set());
  }

  function onPointerDown(e: RPointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch") {
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.current.size >= 2) {
        root.current?.setPointerCapture(e.pointerId);
        if (fingers.current.size === 2) startPinch();
        return;
      }
    }
    if (edit) {
      finishEdit();
      return;
    }
    root.current?.focus({ preventScroll: true });
    if (e.button === 2) return;
    const p = toCanvas(e);
    const t = e.target as HTMLElement;
    root.current!.setPointerCapture(e.pointerId);

    if (e.button === 1 || tool === "hand" || space) {
      drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, view };
      return;
    }
    if (tool === "select") {
      if (t.dataset.corner && only) {
        const r = D.rectOf(only);
        if (r) drag.current = { kind: "resize", base: doc, id: only.id, corner: t.dataset.corner as Corner, rect: r };
        return;
      }
      if (t.dataset.end && only?.t === "arrow") {
        drag.current = { kind: "end", base: doc, id: only.id, which: t.dataset.end as "a" | "b" };
        return;
      }
      const id = D.hit(doc, p, grab, measure);
      if (id) {
        const grp = D.withGroups(doc, [id]);
        const ids = e.shiftKey ? (sel.includes(id) ? sel.filter((s) => !grp.includes(s)) : [...new Set([...sel, ...grp])]) : sel.includes(id) ? sel : grp;
        setSel(ids);
        if (ids.includes(id)) drag.current = { kind: "move", base: doc, ids, start: p, lead: D.contentBounds(doc, ids, measure)!, moved: false };
      } else if (e.pointerType === "touch") {
        // one finger on empty board moves around, the way every touch canvas does
        setSel([]);
        drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, view };
      } else {
        if (!e.shiftKey) setSel([]);
        drag.current = { kind: "marquee", start: p, keep: e.shiftKey ? sel : [] };
      }
      return;
    }
    if (tool === "eraser") {
      const hit = new Set<string>();
      const id = D.hit(doc, p, grab, measure);
      if (id) hit.add(id);
      drag.current = { kind: "erase", hit };
      setErasing(new Set(hit));
      setSel([]);
    } else if (tool === "rect" || tool === "diamond" || tool === "ellipse" || tool === "sticky") drag.current = { kind: "make", tool, start: { x: snap(p.x), y: snap(p.y) } };
    else if (tool === "arrow" || tool === "line") {
      const g = D.glue(doc, p, 14 / view.k);
      const a: D.End = g ? { x: p.x, y: p.y, ...g } : { x: snap(p.x), y: snap(p.y) };
      drag.current = { kind: "arrow", start: a, head: tool === "arrow" };
      setDraft({ t: "arrow", id: "draft", a, b: a, label: "", dashed: false, head: tool === "arrow", ...look({}) });
    } else if (tool === "pen") {
      drag.current = { kind: "pen", pts: [p] };
      setDraft({ t: "pen", id: "draft", pts: [p.x, p.y, p.x, p.y], ...look({}) });
    } else if (tool === "text") {
      const el: Label = { t: "text", id: newId(), x: snap(p.x), y: snap(p.y), text: "", size: 2, bold: false, ...(defaults.color ? { color: defaults.color } : {}) };
      commit(D.add(doc, el));
      done();
      setSel([el.id]);
      setEdit({ id: el.id, text: "" });
      e.preventDefault();
    } else if (tool === "image") files.current?.click();
  }

  function onPointerMove(e: RPointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch" && fingers.current.has(e.pointerId)) {
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pc = pinch.current;
      if (pc && fingers.current.size >= 2) {
        const [a, b] = [...fingers.current.values()];
        const r = rectOfView();
        const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
        const z = D.zoomAt(pc.view, pc.view.k * (d / pc.d), pc.mx, pc.my);
        setView({ ...z, x: z.x + mx - pc.mx, y: z.y + my - pc.my });
        return;
      }
    }
    const d = drag.current;
    const p = toCanvas(e);
    pointer.current = p;
    if (!d) {
      if (tool === "select" && !space && !(e.target as HTMLElement).closest("[data-ui]")) {
        const id = D.hit(doc, p, grab, measure);
        setHover((h) => (h === id ? h : id));
      } else setHover((h) => (h === null ? h : null));
      return;
    }
    switch (d.kind) {
      case "pan":
        setView({ ...d.view, x: d.view.x + e.clientX - d.sx, y: d.view.y + e.clientY - d.sy });
        break;
      case "move": {
        let dx = p.x - d.start.x, dy = p.y - d.start.y;
        if (!d.moved && Math.hypot(dx, dy) * view.k < 3) return;
        d.moved = true;
        dx = snap(d.lead.x + dx) - d.lead.x;
        dy = snap(d.lead.y + dy) - d.lead.y;
        setDoc(D.move(d.base, d.ids, dx, dy));
        break;
      }
      case "marquee": {
        const r = normRect(d.start, p);
        setMarquee(r);
        pick([...new Set([...d.keep, ...D.within(doc, r, measure)])]);
        break;
      }
      case "resize": {
        const { rect: r, corner } = d;
        const el = D.byId(d.base, d.id)!;
        const min = D.GRID * 3;
        const W = corner.includes("w"), E = corner.includes("e"), N = corner.includes("n"), S = corner.includes("s");
        let x1 = r.x, x2 = r.x + r.w, y1 = r.y, y2 = r.y + r.h;
        if (W) x1 = Math.min(snap(p.x), x2 - min);
        if (E) x2 = Math.max(snap(p.x), x1 + min);
        if (N) y1 = Math.min(snap(p.y), y2 - min);
        if (S) y2 = Math.max(snap(p.y), y1 + min);
        if (el.t === "image") {
          // pictures keep their proportions: the width leads, the height follows
          const h = Math.max(16, Math.round(((x2 - x1) * r.h) / r.w));
          if (N) y1 = y2 - h;
          else y2 = y1 + h;
        }
        setDoc(D.update(d.base, d.id, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } as Partial<El>));
        break;
      }
      case "end": {
        const arrow = D.byId(d.base, d.id);
        const other = arrow && arrow.t === "arrow" ? D.endPoint(d.base, d.which === "a" ? arrow.b : arrow.a) : undefined;
        const g = D.glue(d.base, p, 14 / view.k, d.id, other);
        setDoc(D.setEnd(d.base, d.id, d.which, g ? { x: p.x, y: p.y, ...g } : { x: snap(p.x), y: snap(p.y) }));
        break;
      }
      case "make": {
        const r = normRect(d.start, { x: snap(p.x), y: snap(p.y) });
        if (r.w < 8 && r.h < 8) return;
        setDraft(d.tool === "sticky" ? { t: "sticky", id: "draft", ...r, text: "" } : { t: "box", id: "draft", ...r, title: "", sub: "", style: "plain", shape: d.tool === "rect" ? undefined : (d.tool as Shape), ...look({}) });
        break;
      }
      case "arrow": {
        const g = D.glue(doc, p, 14 / view.k, undefined, D.endPoint(doc, d.start));
        const b: D.End = g ? { x: p.x, y: p.y, ...g } : { x: snap(p.x), y: snap(p.y) };
        setDraft({ t: "arrow", id: "draft", a: d.start, b, label: "", dashed: false, head: d.head, ...look({}) });
        break;
      }
      case "pen": {
        d.pts.push(p);
        setDraft({ t: "pen", id: "draft", pts: d.pts.flatMap((q) => [q.x, q.y]), ...look({}) });
        break;
      }
      case "erase": {
        const id = D.hit(doc, p, grab * 1.5, measure);
        if (id && !d.hit.has(id)) {
          d.hit.add(id);
          setErasing(new Set(d.hit));
        }
        break;
      }
    }
  }

  function onPointerUp(e: RPointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch") {
      fingers.current.delete(e.pointerId);
      if (pinch.current) {
        if (fingers.current.size < 2) pinch.current = null;
        drag.current = null;
        if (root.current?.hasPointerCapture(e.pointerId)) root.current.releasePointerCapture(e.pointerId);
        return;
      }
    }
    const d = drag.current;
    drag.current = null;
    if (root.current?.hasPointerCapture(e.pointerId)) root.current.releasePointerCapture(e.pointerId);
    if (!d) return;
    const p = toCanvas(e);
    switch (d.kind) {
      case "move":
      case "resize":
      case "end":
        commit(docRef.current, d.base);
        break;
      case "marquee":
        setMarquee(null);
        break;
      case "erase":
        setErasing(new Set());
        if (d.hit.size) commit(D.remove(doc, d.hit));
        break;
      case "make": {
        const r = normRect(d.start, { x: snap(p.x), y: snap(p.y) });
        const click = r.w < 8 && r.h < 8;
        const size = d.tool === "sticky" ? { w: 240, h: 112 } : { w: 160, h: 72 };
        const min = d.tool === "sticky" ? { w: 96, h: 64 } : { w: 48, h: 32 };
        const geo = click ? { x: d.start.x, y: d.start.y, ...size } : { x: r.x, y: r.y, w: Math.max(r.w, min.w), h: Math.max(r.h, min.h) };
        const el: El = d.tool === "sticky"
          ? { t: "sticky", id: newId(), ...geo, text: "" }
          : { t: "box", id: newId(), ...geo, title: "", sub: "", style: "plain", ...(d.tool === "rect" ? {} : { shape: d.tool }), ...look({}), ...(defaults.fill ? { fill: defaults.fill } : {}) };
        setDraft(null);
        commit(D.add(doc, el));
        done();
        setSel([el.id]);
        setEdit({ id: el.id, text: "" });
        break;
      }
      case "arrow": {
        const cur = draft?.t === "arrow" ? draft : null;
        setDraft(null);
        if (!cur) break;
        const a = D.endPoint(doc, cur.a), b = D.endPoint(doc, cur.b);
        if (Math.hypot(a.x - b.x, a.y - b.y) < 12) break;
        const el: Arrow = { ...cur, id: newId(), ...(!cur.head ? { straight: true } : {}) };
        commit(D.add(doc, el));
        setSel([el.id]);
        done();
        break;
      }
      case "pen": {
        setDraft(null);
        const pts = D.simplify(d.pts, 0.8 / view.k);
        if (pts.length < 2 && Math.hypot(d.pts[0].x - p.x, d.pts[0].y - p.y) < 1) pts.push({ x: pts[0].x + 0.1, y: pts[0].y });
        if (pts.length < 2) break;
        const el: El = { t: "pen", id: newId(), pts: pts.flatMap((q) => [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10]), ...look({}) };
        commit(D.add(doc, el));
        break; // stays on the pen, so a drawing can be made in strokes
      }
    }
  }

  /** Switch a file card between a one-line link and the thing itself. Opening it up makes room. */
  function toggleEmbed(card: D.FileCard) {
    const on = !card.embed;
    const kind = fileKind(card.mime, card.name);
    const size = on ? (kind === "audio" ? { w: 320, h: 80 } : kind === "pdf" ? { w: 360, h: 460 } : { w: 360, h: 260 }) : { w: 240, h: 32 };
    commit(D.update<D.FileCard>(doc, card.id, { embed: on || undefined, ...size }));
  }

  const [viewing, setViewing] = useState<string | null>(null);
  function openCard(card: D.FileCard) {
    if (fileKind(card.mime, card.name) === "pdf") onOpenPdf(card.blob);
    else setViewing(card.blob);
  }

  function onDoubleClick(e: React.MouseEvent) {
    if (tool !== "select") return;
    const p = toCanvas(e);
    const id = D.hit(doc, p, grab, measure);
    if (id) {
      const hit = D.byId(doc, id);
      if (hit?.t === "file") return openCard(hit);
      return startEdit(id);
    }
    const el: Label = { t: "text", id: newId(), x: snap(p.x), y: snap(p.y), text: "", size: 2, bold: false, ...(defaults.color ? { color: defaults.color } : {}) };
    commit(D.add(doc, el));
    setSel([el.id]);
    setEdit({ id: el.id, text: "" });
  }

  const selectAll = () => pick(doc.els.filter((x) => !x.locked).map((x) => x.id));

  function onContextMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }) {
    const p = toCanvas(e);
    const id = D.hit(doc, p, grab, measure);
    if (id && !sel.includes(id)) pick([id]);
    const els = id ? D.withGroups(doc, sel.includes(id) ? sel : [id]).map((i) => D.byId(doc, i)!) : selected;
    const hasLocked = doc.els.some((x) => x.locked);
    const editable = id && ["box", "sticky", "text", "arrow"].includes(D.byId(doc, id)?.t ?? "");
    cm.show(
      e,
      id || sel.length
        ? [
            ...(els.length === 1 && els[0].t === "file" && fileKind(els[0].mime, els[0].name) !== "other"
              ? [{ label: els[0].embed ? "Show as a link" : "Show in place", icon: "file" as IconName, onSelect: () => toggleEmbed(els[0] as D.FileCard) }]
              : []),
            { label: "Edit text", icon: "edit", disabled: !editable, onSelect: () => id && startEdit(id) },
            { label: "Copy", icon: "copy", hint: "⌘C", onSelect: () => copySel() },
            { label: "Cut", hint: "⌘X", onSelect: () => copySel(true) },
            { label: "Duplicate", hint: "⌘D", onSelect: duplicateSel },
            "sep",
            { label: "Bring to front", icon: "front", hint: "]", onSelect: () => reorderSel("front") },
            { label: "Send to back", icon: "back", hint: "[", onSelect: () => reorderSel("back") },
            "sep",
            { label: els.length > 1 ? "Group" : "Group (select more first)", icon: "group", hint: "⌘G", disabled: els.length < 2, onSelect: groupSel },
            { label: "Ungroup", hint: "⇧⌘G", disabled: !els.some((x) => x.group), onSelect: ungroupSel },
            { label: "Lock", icon: "lock", hint: "⇧⌘L", onSelect: () => lockSel(true) },
            "sep",
            { label: "Delete", icon: "trash", hint: "Del", onSelect: deleteSel },
          ]
        : [
            { label: "Paste", hint: "⌘V", disabled: !sessionStorage.getItem(CLIP_KEY), onSelect: () => (pointer.current = p, pasteClip()) },
            { label: "Select all", hint: "⌘A", onSelect: selectAll },
            { label: "Fit drawing", icon: "fit", hint: "⇧1", onSelect: () => fit() },
            { label: "Add image…", icon: "image", onSelect: () => files.current?.click() },
            { label: "Add file…", icon: "file", onSelect: () => anyFiles.current?.click() },
            { label: "Unlock everything", icon: "lock", disabled: !hasLocked, onSelect: () => commit(D.restyle(doc, doc.els.map((x) => x.id), { locked: false })) },
          ],
    );
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      // the keyboard way to the right-click menu: at the selection, or the middle of the board
      const r = rectOfView();
      const b = sel.length ? D.contentBounds(doc, sel, measure) : null;
      onContextMenu({
        clientX: b ? r.left + view.x + (b.x + b.w / 2) * view.k : r.left + r.width / 2,
        clientY: b ? r.top + view.y + (b.y + b.h / 2) * view.k : r.top + r.height / 2,
        preventDefault: () => e.preventDefault(),
        stopPropagation: () => e.stopPropagation(),
      });
    } else if (e.code === "Space") {
      e.preventDefault();
      setSpace(true);
    } else if (mod && e.code === "KeyZ") {
      e.preventDefault();
      e.shiftKey ? doRedo() : doUndo();
    } else if (mod && e.code === "KeyY") {
      e.preventDefault();
      doRedo();
    } else if (mod && e.code === "KeyD") {
      e.preventDefault();
      duplicateSel();
    } else if (mod && e.code === "KeyA") {
      e.preventDefault();
      selectAll();
    } else if (mod && e.code === "KeyC") copySel();
    else if (mod && e.code === "KeyX") {
      e.preventDefault();
      copySel(true);
    } else if (mod && e.code === "KeyG") {
      e.preventDefault();
      e.shiftKey ? ungroupSel() : groupSel();
    } else if (mod && e.shiftKey && e.code === "KeyL") {
      e.preventDefault();
      lockSel(true);
    } else if (mod && e.code === "Digit0") {
      e.preventDefault();
      fit();
    } else if (mod && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      zoomBy(1.25);
    } else if (mod && e.key === "-") {
      e.preventDefault();
      zoomBy(0.8);
    } else if (mod || e.altKey) return;
    else if (e.shiftKey && e.code === "Digit1") fit();
    else if (e.shiftKey && e.code === "Digit2") fit(sel);
    else if (e.code === "KeyQ") setKeepTool((k) => !k);
    else if (e.code === "KeyG" && !e.shiftKey) setSnapOn((s) => !s);
    else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      deleteSel();
    } else if (e.key === "Escape") {
      setSel([]);
      setTool("select");
    } else if (e.key === "Enter" && only) {
      e.preventDefault();
      startEdit(only.id);
    } else if (e.key === "]") reorderSel("front");
    else if (e.key === "[") reorderSel("back");
    else if (e.key.startsWith("Arrow") && sel.length) {
      e.preventDefault();
      const s = e.shiftKey ? D.GRID * 4 : D.GRID;
      commit(D.move(doc, sel, e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0, e.key === "ArrowUp" ? -s : e.key === "ArrowDown" ? s : 0));
    } else if (KEY_TOOL[e.code] && !e.shiftKey) {
      const t = KEY_TOOL[e.code];
      setTool(t);
      if (t === "image") files.current?.click();
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    if ((e.target as HTMLElement).tagName === "TEXTAREA" || (e.target as HTMLElement).tagName === "INPUT") return;
    const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    e.preventDefault();
    if (imgs.length) void addImages(imgs, pointer.current ?? undefined);
    else pasteClip();
  }

  // ── drawing

  const bounds = (e: El) => D.boundsOf(doc, e, measure);
  const all = draft ? [...doc.els, draft] : doc.els;
  const nothing = doc.els.length === 0 && !draft;
  const cursor = tool === "hand" || space ? "grab" : tool === "select" ? (hover ? "move" : "default") : tool === "image" ? "copy" : "crosshair";
  const handle = 10 / view.k;
  const gridStep = 16 * view.k < 9 ? 64 : 16 * view.k < 14 ? 32 : 16;
  const ghost = (id: string) => (id === "draft" ? 0.55 : erasing.has(id) ? 0.2 : 1);

  function field(e: El, cls: string, css?: CSSProperties) {
    return (
      <textarea
        autoFocus
        aria-label="Text"
        value={edit!.text}
        rows={Math.max(1, edit!.text.split("\n").length)}
        onChange={(ev) => setEdit({ id: e.id, text: ev.target.value })}
        onBlur={() => finishEdit()}
        onKeyDown={(ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            finishEdit(false);
          } else if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
            ev.preventDefault();
            finishEdit();
          }
          ev.stopPropagation();
        }}
        className={`pointer-events-auto block w-full resize-none overflow-hidden bg-transparent outline-none ${cls}`}
        style={css}
      />
    );
  }

  function renderEl(e: El) {
    const editing = edit?.id === e.id;
    if (e.t === "box") {
      const dark = e.style === "dark";
      const ink = e.color ?? INK;
      const bg = e.fill ?? (dark ? ink : PAPER);
      const text = e.fill ? "#1e1e1e" : dark ? PAPER : INK;
      const sw = e.weight ?? 2;
      const shaped = e.shape === "ellipse" || e.shape === "diamond";
      const dash = e.style === "dashed" ? "dashed" : "solid";
      const first = e.title;
      return (
        <div
          key={e.id}
          className={`absolute ${shaped ? "flex items-center justify-center px-[14%] text-center" : "overflow-hidden px-4 py-2.5"}`}
          style={{
            ...sizeCss(e),
            color: text,
            opacity: ghost(e.id),
            ...(e.shape === "diamond"
              ? {}
              : { background: bg, border: `${sw}px ${dash} ${ink}`, borderRadius: e.shape === "ellipse" ? "50%" : 10 }),
          }}
        >
          {e.shape === "diamond" && (
            <svg className="absolute inset-0 overflow-visible" width={e.w} height={e.h} aria-hidden>
              <polygon points={`${e.w / 2},0 ${e.w},${e.h / 2} ${e.w / 2},${e.h} 0,${e.h / 2}`} fill={bg} stroke={ink} strokeWidth={sw} strokeLinejoin="round" strokeDasharray={dash === "dashed" ? "6 5" : undefined} />
            </svg>
          )}
          <div className={`relative ${shaped ? "w-full" : ""}`}>
            {editing ? (
              field(e, `text-[16px] leading-[1.35] font-semibold ${shaped ? "text-center" : ""}`)
            ) : (
              <>
                <div className="text-[16px] leading-[1.35] font-semibold break-words whitespace-pre-wrap">{first}</div>
                {e.sub && <div className="mt-0.5 font-mono text-[12px] leading-[1.4] break-words whitespace-pre-wrap opacity-70">{e.sub}</div>}
              </>
            )}
          </div>
        </div>
      );
    }
    if (e.t === "sticky") {
      return (
        <div key={e.id} className="absolute overflow-hidden rounded-md" style={{ ...sizeCss(e), background: "#ffec99", color: "#1e1e1e", boxShadow: "0 0 0 1px rgba(0,0,0,.08), 0 2px 8px rgba(0,0,0,.18)", opacity: ghost(e.id) }}>
          <div className="px-3.5 py-3">
            {editing ? field(e, "text-[15px] leading-[1.5] font-medium") : <div className="text-[15px] leading-[1.5] font-medium break-words whitespace-pre-wrap">{e.text}</div>}
          </div>
        </div>
      );
    }
    if (e.t === "text") {
      const size = D.TEXT_SIZES[e.size - 1];
      const css: CSSProperties = { fontSize: size, lineHeight: 1.35, fontWeight: e.bold ? 700 : 400, color: e.color ?? INK };
      return (
        <div key={e.id} className="absolute whitespace-pre" style={{ left: e.x, top: e.y, minWidth: 8, opacity: ghost(e.id), ...css }}>
          {editing ? field(e, "whitespace-pre", { ...css, width: Math.max(80, measure(edit!.text, size, e.bold).w + 24) }) : e.text}
        </div>
      );
    }
    if (e.t === "file") {
      const rec = stored.get(e.blob)?.data;
      const kind = fileKind(e.mime, e.name);
      const only = sel.length === 1 && sel[0] === e.id;
      if (e.embed && rec && kind !== "other") {
        // Shown in place. The media takes the pointer only once the card is selected, so a click on an
        // unselected card still selects and drags it, and a selected one can be played.
        return (
          <div key={e.id} className="absolute flex flex-col overflow-hidden bg-paper" style={{ ...sizeCss(e), border: `1.5px solid ${INK}`, opacity: ghost(e.id) }}>
            <div className="flex h-6 shrink-0 items-center border-b px-2 font-mono text-[11px]" style={{ borderColor: INK }}>
              <span className="truncate">{e.name}</span>
            </div>
            <div className="min-h-0 flex-1" style={{ pointerEvents: only ? "auto" : "none" }} onPointerDown={(ev) => only && ev.stopPropagation()}>
              <CardMedia id={e.blob} rec={rec} kind={kind} onOpenPdf={onOpenPdf} />
            </div>
          </div>
        );
      }
      return (
        <div key={e.id} title="Double-click to open" className="notch-sm absolute flex items-center gap-2 overflow-hidden bg-hair/60 px-2.5 text-[13px]" style={{ ...sizeCss(e), opacity: ghost(e.id) }}>
          <span className="shrink-0 font-mono text-[10px] font-semibold text-muted">
            {kind === "pdf" ? "PDF" : kind === "video" ? "VID" : kind === "audio" ? "AUD" : kind === "image" ? "IMG" : (e.name.split(".").pop() ?? "").slice(0, 4).toUpperCase() || "FILE"}
          </span>
          <span className="min-w-0 flex-1 truncate">{e.name}</span>
          <span className="shrink-0 font-mono text-[11px] text-muted">{rec ? formatBytes(rec.size) : "…"}</span>
        </div>
      );
    }
    if (e.t === "image") {
      const src = imageUrl(e.blob);
      return src ? (
        <img key={e.id} src={src} alt="" draggable={false} className="absolute" style={{ ...sizeCss(e), borderRadius: 6, boxShadow: "0 0 0 1px rgba(0,0,0,.12), 0 2px 8px rgba(0,0,0,.14)", opacity: ghost(e.id) }} />
      ) : (
        <div key={e.id} className="absolute grid place-items-center font-mono text-[11px] text-muted" style={{ ...sizeCss(e), borderRadius: 6, border: `1px dashed ${INK}` }}>
          loading image…
        </div>
      );
    }
    return null;
  }

  const arrows = all.filter((e): e is Arrow => e.t === "arrow");
  const selBounds = selected.map((e) => ({ e, r: bounds(e) }));
  const group = selected.length > 1 ? D.contentBounds(doc, sel, measure) : null;
  const resizable = only && D.rectOf(only) ? D.rectOf(only)! : null;

  // The properties panel: for what is selected, or for what the active tool will draw.
  const drawing = ["rect", "diamond", "ellipse", "arrow", "line", "pen", "text"].includes(tool);
  const subject = selected.length ? selected : null;
  const kinds = new Set(subject ? subject.map((e) => e.t) : tool === "rect" || tool === "diamond" || tool === "ellipse" ? ["box"] : drawing ? [tool === "line" ? "arrow" : tool] : []);
  const showPanel = !edit && (subject !== null || drawing);
  const first = subject?.[0] as (El & Record<string, unknown>) | undefined;
  const cur = (k: "color" | "fill" | "weight") => (first ? (first[k] as string | number | undefined) : defaults[k]);
  const colored = kinds.has("box") || kinds.has("arrow") || kinds.has("pen") || kinds.has("text");
  const weighted = kinds.has("box") || kinds.has("arrow") || kinds.has("pen");

  const row = (label: string, children: ReactNode) => (
    <div>
      <div className="mb-1 text-[12px] font-medium text-muted">{label}</div>
      <div className="flex flex-wrap items-center gap-0.5">{children}</div>
    </div>
  );

  return (
    <div
      ref={root}
      tabIndex={0}
      role="application"
      aria-label="Drawing board"
      onKeyDown={onKeyDown}
      onKeyUp={(e) => e.code === "Space" && setSpace(false)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setSpace(false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHover(null)}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onPaste={onPaste}
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void addAny(e.dataTransfer.files, toCanvas(e));
      }}
      className="drawing-board enter-fade relative h-full min-h-[60dvh] touch-none overflow-hidden bg-side outline-none select-none"
      style={{
        cursor,
        backgroundImage: snapOn ? "radial-gradient(color-mix(in srgb, var(--color-ink) 16%, transparent) 1px, transparent 1.4px)" : undefined,
        backgroundSize: `${gridStep * view.k}px ${gridStep * view.k}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <div className="pointer-events-none absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, visibility: ready ? "visible" : "hidden" }}>
        <svg className="absolute top-0 left-0 overflow-visible" width={1} height={1} shapeRendering="geometricPrecision">
          {all.map((e) => {
            if (e.t === "pen") {
              const pts: Pt[] = [];
              for (let i = 0; i + 1 < e.pts.length; i += 2) pts.push({ x: e.pts[i], y: e.pts[i + 1] });
              const d = D.smoothPath(pts);
              return (
                <g key={e.id} opacity={ghost(e.id)}>
                  {(sel.includes(e.id) || hover === e.id) && <path d={d} fill="none" stroke={ACCENT} strokeOpacity={sel.includes(e.id) ? 0.28 : 0.16} strokeWidth={(e.weight ?? 2) * 1.25 + 8} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
                  <path d={d} fill="none" stroke={e.color ?? INK} strokeWidth={(e.weight ?? 2) * 1.25} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                </g>
              );
            }
            if (e.t !== "arrow") return null;
            const pts = D.arrowPath(draft?.id === e.id ? D.emptyDoc() : doc, e);
            const color = e.color ?? INK;
            const w = e.weight ?? 2;
            const path = D.roundedPath(pts);
            return (
              <g key={e.id} opacity={ghost(e.id)}>
                {(sel.includes(e.id) || hover === e.id) && <path d={path} fill="none" stroke={ACCENT} strokeOpacity={sel.includes(e.id) ? 0.28 : 0.16} strokeWidth={w + 8} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
                <path d={path} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={e.dashed ? "7 6" : undefined} vectorEffect="non-scaling-stroke" />
                {e.head && pts.length > 1 && <path d={D.arrowHead(pts, w)} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
              </g>
            );
          })}
        </svg>

        {all.map(renderEl)}

        {arrows.map((a) => {
          const pts = D.arrowPath(a.id === "draft" ? D.emptyDoc() : doc, a);
          const editing = edit?.id === a.id;
          if (!a.label && !editing) return null;
          const m = D.labelPoint(pts);
          return (
            <div key={`l${a.id}`} className="absolute -translate-x-1/2 -translate-y-1/2 px-1.5 font-mono text-[12px] whitespace-nowrap" style={{ left: m.x, top: m.y, background: "var(--color-side)" }}>
              {editing ? (
                <input
                  autoFocus
                  aria-label="Arrow label"
                  value={edit!.text}
                  size={Math.max(6, edit!.text.length + 1)}
                  onChange={(ev) => setEdit({ id: a.id, text: ev.target.value })}
                  onBlur={() => finishEdit()}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter") finishEdit();
                    else if (ev.key === "Escape") finishEdit(false);
                    ev.stopPropagation();
                  }}
                  className="pointer-events-auto bg-transparent text-center outline-none"
                />
              ) : (
                a.label
              )}
            </div>
          );
        })}

        {/* hover and selection */}
        {!draft && !drag.current && hover && !sel.includes(hover) && (() => {
          const e = D.byId(doc, hover);
          if (!e || e.t === "arrow" || e.t === "pen") return null;
          const r = bounds(e), pad = 4 / view.k;
          return <div className="absolute" style={{ left: r.x - pad, top: r.y - pad, width: r.w + pad * 2, height: r.h + pad * 2, outline: `${1.5 / view.k}px solid color-mix(in srgb, ${ACCENT} 45%, transparent)`, borderRadius: 6 / view.k }} />;
        })()}
        {!draft &&
          selBounds.map(({ e, r }) => {
            if (e.t === "arrow" || e.t === "pen") return null;
            const pad = 5 / view.k;
            return <div key={`s${e.id}`} className="absolute" style={{ left: r.x - pad, top: r.y - pad, width: r.w + pad * 2, height: r.h + pad * 2, outline: `${1.5 / view.k}px solid ${ACCENT}`, borderRadius: 6 / view.k }} />;
          })}
        {group && <div className="absolute" style={{ ...sizeCss({ x: group.x - 10 / view.k, y: group.y - 10 / view.k, w: group.w + 20 / view.k, h: group.h + 20 / view.k }), outline: `${1.5 / view.k}px dashed ${ACCENT}`, borderRadius: 8 / view.k }} />}
        {resizable && !edit && !only?.locked &&
          (only?.t === "image" ? (["nw", "ne", "sw", "se"] as Corner[]) : (["nw", "n", "ne", "e", "se", "s", "sw", "w"] as Corner[])).map((c) => {
            const pad = 5 / view.k;
            const mid = (c.includes("e") || c.includes("w")) && !(c.includes("n") || c.includes("s")) ? "y" : (c.includes("n") || c.includes("s")) && !(c.includes("e") || c.includes("w")) ? "x" : null;
            const cx = c.includes("w") ? resizable.x - pad : c.includes("e") ? resizable.x + resizable.w + pad : resizable.x + resizable.w / 2;
            const cy = c.includes("n") ? resizable.y - pad : c.includes("s") ? resizable.y + resizable.h + pad : resizable.y + resizable.h / 2;
            // edge handles are short bars, so they read as "stretch" rather than "scale"
            const w = mid === "x" ? handle * 1.8 : handle, h = mid === "y" ? handle * 1.8 : handle;
            if (mid === "x" && resizable.w < 56) return null;
            if (mid === "y" && resizable.h < 56) return null;
            return (
              <div
                key={c}
                data-corner={c}
                className="pointer-events-auto absolute"
                style={{ left: cx - w / 2, top: cy - h / 2, width: w, height: h, background: PAPER, border: `${1.5 / view.k}px solid ${ACCENT}`, borderRadius: 3 / view.k, cursor: CURSOR[c] }}
              />
            );
          })}
        {only?.t === "arrow" && !edit &&
          (["a", "b"] as const).map((w) => {
            const p = D.endPoint(doc, only[w]);
            const sz = handle * 1.3;
            return (
              <div
                key={w}
                data-end={w}
                className="pointer-events-auto absolute rounded-full"
                style={{ left: p.x - sz / 2, top: p.y - sz / 2, width: sz, height: sz, background: PAPER, border: `${1.5 / view.k}px solid ${ACCENT}`, cursor: "move" }}
              />
            );
          })}
        {marquee && <div className="absolute" style={{ ...sizeCss(marquee), border: `${1 / view.k}px solid ${ACCENT}`, background: `color-mix(in srgb, ${ACCENT} 10%, transparent)`, borderRadius: 2 / view.k }} />}
      </div>

      {/* tools */}
      <div data-ui className={`drawing-tools absolute top-3 left-1/2 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${ISLAND}`} style={{ boxShadow: LIFT }} role="toolbar" aria-label="Drawing tools" onPointerDown={(e) => e.stopPropagation()}>
        <Btn on={keepTool} label="Keep the tool after drawing (Q)" onClick={() => setKeepTool((k) => !k)}>
          <Glyph name="lock" />
        </Btn>
        <span aria-hidden className="mx-1 h-5 w-px bg-hair" />
        {TOOLS.map((t, i) => (
          <span key={t.tool} className="flex">
            {(i === 2 || i === 8) && <span aria-hidden className="mx-1 my-2 w-px bg-hair" />}
            <Btn on={tool === t.tool} hint={t.key} label={`${t.label} (${t.key})`} onClick={() => (setTool(t.tool), t.tool === "image" && files.current?.click())}>
              <Glyph name={t.tool} />
            </Btn>
          </span>
        ))}
      </div>

      {/* title */}
      <input
        aria-label="Drawing title"
        value={page.data.title}
        onChange={(e) => onChange({ title: e.target.value })}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Enter" && root.current?.focus()}
        placeholder="Untitled drawing"
        data-ui
        className="drawing-title absolute top-[68px] left-3 w-[min(220px,calc(100%-1.5rem))] truncate rounded-md bg-transparent px-2 py-1 text-[14px] font-semibold tracking-[-0.01em] outline-none placeholder:text-muted/60 hover:bg-hair/40 focus:bg-paper focus:ring-1 focus:ring-ink"
      />

      {usedIn.length > 0 && (
        <button
          type="button"
          data-ui
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            cm.at(r.left, r.bottom + 4, usedIn.slice(0, 12).map((p) => ({ label: p.data.title || "Untitled", icon: "file" as IconName, onSelect: () => onOpenPage(p.id) })));
          }}
          className="drawing-title absolute top-[70px] left-[236px] px-2 py-1 font-mono text-[11px] text-muted hover:text-ink"
        >
          Also in {usedIn.length} {usedIn.length === 1 ? "page" : "pages"}
        </button>
      )}

      {/* properties */}
      {showPanel && (
        <div data-ui className={`enter [--enter-y:-4px] drawing-properties absolute top-[108px] left-3 max-h-[calc(100%-180px)] w-[240px] space-y-3 overflow-y-auto p-3 ${ISLAND}`} style={{ boxShadow: LIFT }} role="group" aria-label="Properties" onPointerDown={(e) => e.stopPropagation()}>
          {colored &&
            row(
              "Stroke",
              <>
                <Swatch label="Default ink" on={!cur("color")} onClick={() => style({ color: undefined })} />
                {D.PALETTE.map((c) => (
                  <Swatch key={c} color={c} label={c} on={cur("color") === c} onClick={() => style({ color: c })} />
                ))}
              </>,
            )}
          {kinds.has("box") &&
            row(
              "Fill",
              <>
                <Swatch tint label="No fill" on={!cur("fill")} onClick={() => style({ fill: undefined })} />
                {D.TINTS.map((c) => (
                  <Swatch key={c} color={c} label={`Fill ${c}`} on={cur("fill") === c} onClick={() => style({ fill: c })} />
                ))}
              </>,
            )}
          {weighted &&
            row(
              "Width",
              <>
                {([1, 2, 4] as const).map((w) => (
                  <Btn key={w} small label={["Thin", "Medium", "Bold"][[1, 2, 4].indexOf(w)]} on={(cur("weight") ?? 2) === w} onClick={() => style({ weight: w === 2 ? undefined : w })}>
                    <span className="block w-4 bg-current" style={{ height: w }} />
                  </Btn>
                ))}
              </>,
            )}
          {kinds.has("box") && subject &&
            row(
              "Shape",
              <>
                {(["rect", "ellipse", "diamond"] as const).map((s) => (
                  <Btn key={s} small label={s === "rect" ? "Rectangle" : s[0].toUpperCase() + s.slice(1)} on={subject.every((e) => e.t !== "box" || (e.shape ?? "rect") === s)} onClick={() => style({ shape: s === "rect" ? undefined : s })}>
                    <Icon name={s} />
                  </Btn>
                ))}
              </>,
            )}
          {kinds.has("box") && subject &&
            row(
              "Style",
              (["plain", "dark", "dashed"] as const).map((s) => (
                <Btn key={s} small label={`${s[0].toUpperCase()}${s.slice(1)} box`} on={subject.every((e) => e.t !== "box" || e.style === s)} onClick={() => style({ style: s })}>
                  <span className="block size-4" style={{ border: `1.5px ${s === "dashed" ? "dashed" : "solid"} currentColor`, background: s === "dark" ? "currentColor" : "transparent" }} />
                </Btn>
              )),
            )}
          {kinds.has("arrow") && subject &&
            row(
              "Line",
              <>
                <Btn small label="Dashed" on={subject.some((e) => e.t === "arrow" && e.dashed)} onClick={() => style({ dashed: !subject.some((e) => e.t === "arrow" && e.dashed) })}>
                  <span className="block h-0 w-4 border-t-2 border-dashed border-current" />
                </Btn>
                <Btn small label="Arrowhead" on={subject.some((e) => e.t === "arrow" && e.head)} onClick={() => style({ head: !subject.some((e) => e.t === "arrow" && e.head) })}>
                  <Icon name="arrow" />
                </Btn>
                <Btn small label="Right-angle route" on={subject.every((e) => e.t !== "arrow" || !e.straight)} onClick={() => style({ straight: false })}>
                  <Icon name="elbow" />
                </Btn>
                <Btn small label="Straight" on={subject.every((e) => e.t !== "arrow" || !!e.straight)} onClick={() => style({ straight: true })}>
                  <Icon name="line" />
                </Btn>
              </>,
            )}
          {kinds.has("text") && subject &&
            row(
              "Text",
              <>
                {([1, 2, 3] as const).map((s) => (
                  <Btn key={s} small label={`${["Small", "Medium", "Large"][s - 1]} text`} on={subject.every((e) => e.t !== "text" || e.size === s)} onClick={() => style({ size: s })}>
                    <span className="font-semibold" style={{ fontSize: 9 + s * 3 }}>
                      A
                    </span>
                  </Btn>
                ))}
                <Btn small label="Bold" on={subject.some((e) => e.t === "text" && e.bold)} onClick={() => style({ bold: !subject.some((e) => e.t === "text" && e.bold) })}>
                  <Icon name="bold" />
                </Btn>
              </>,
            )}
          {subject && selected.length > 1 &&
            row(
              "Align",
              <>
                {(
                  [["left", "align-l"], ["center", "align-c"], ["right", "align-r"], ["top", "align-t"], ["middle", "align-m"], ["bottom", "align-b"]] as [D.Align, IconName][]
                ).map(([how, icon]) => (
                  <Btn key={how} small label={`Align ${how}`} onClick={() => commit(D.align(doc, sel, how, measure))}>
                    <Icon name={icon} />
                  </Btn>
                ))}
                <Btn small label="Space out evenly across" disabled={selected.length < 3} onClick={() => commit(D.distribute(doc, sel, "x", measure))}>
                  <Icon name="dist-h" />
                </Btn>
                <Btn small label="Space out evenly down" disabled={selected.length < 3} onClick={() => commit(D.distribute(doc, sel, "y", measure))}>
                  <Icon name="dist-v" />
                </Btn>
              </>,
            )}
          {subject &&
            row(
              "Actions",
              <>
                <Btn small label="Bring to front (])" onClick={() => reorderSel("front")}>
                  <Icon name="front" />
                </Btn>
                <Btn small label="Send to back ([)" onClick={() => reorderSel("back")}>
                  <Icon name="back" />
                </Btn>
                <Btn small label="Duplicate (⌘D)" onClick={duplicateSel}>
                  <Icon name="copy" />
                </Btn>
                <Btn small label={selected.some((e) => e.group) && selected.length > 1 && selected.every((e) => e.group === selected[0].group) ? "Ungroup (⇧⌘G)" : "Group (⌘G)"} disabled={selected.length < 2 && !selected.some((e) => e.group)} onClick={() => (selected.every((e) => e.group && e.group === selected[0].group) ? ungroupSel() : groupSel())}>
                  <Icon name="group" />
                </Btn>
                <Btn small label="Lock in place (⇧⌘L)" onClick={() => lockSel(true)}>
                  <Glyph name="lock" />
                </Btn>
                <Btn small label="Delete (Del)" onClick={deleteSel}>
                  <Icon name="trash" />
                </Btn>
              </>,
            )}
        </div>
      )}

      {nothing && ready && tool==="select" && (
        <div className="enter-fade pointer-events-none absolute inset-0 grid place-items-center text-center font-mono text-[12px] text-muted">
          <div className="space-y-1.5">
            <Icon name="canvas" size={3} className="mx-auto opacity-30" />
            <p className="max-md:hidden">R box · O ellipse · D diamond · A arrow · P pen · T text</p>
            <p className="md:hidden">Choose a tool to start. Pinch to zoom.</p>
            <p className="max-md:hidden">Double-click anywhere to write, scroll to pan, pinch or ⌘-scroll to zoom</p>
          </div>
        </div>
      )}

      {notice && (
        <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setNotice("")} data-ui className={`enter-fade absolute bottom-16 left-1/2 -translate-x-1/2 px-3.5 py-2 text-[13px] ${ISLAND}`} style={{ boxShadow: LIFT }}>
          {notice}
        </button>
      )}

      {ready && doc.els.length > 0 && <Minimap doc={doc} view={view} size={rectOfView()} measure={measure} onJump={(p) => { const r = rectOfView(); setView((v) => ({ ...v, x: r.width / 2 - p.x * v.k, y: r.height / 2 - p.y * v.k })); }} />}

      {/* zoom, history, grid, export */}
      <div data-ui className="drawing-actions absolute bottom-3 left-3 flex items-center gap-2" onPointerDown={(e) => e.stopPropagation()}>
        <div className={`flex items-center p-0.5 ${ISLAND}`} style={{ boxShadow: LIFT }}>
          <Btn label="Zoom out (⌘-)" onClick={() => zoomBy(0.8)}>
            <Icon name="minus" />
          </Btn>
          <button type="button" aria-label="Reset zoom to 100%" title="Reset zoom" onClick={() => setView((v) => D.zoomAt(v, 1, rectOfView().width / 2, rectOfView().height / 2))} className="h-9 min-w-14 rounded-lg px-2 font-mono text-[12px] hover:bg-hair/60">
            {Math.round(view.k * 100)}%
          </button>
          <Btn label="Zoom in (⌘+)" onClick={() => zoomBy(1.25)}>
            <Icon name="plus" />
          </Btn>
          <Btn label="Fit drawing (⇧1)" onClick={() => fit()}>
            <Icon name="fit" />
          </Btn>
        </div>
        <div className={`flex items-center p-0.5 ${ISLAND}`} style={{ boxShadow: LIFT }}>
          <Btn label="Undo (⌘Z)" disabled={!hist.undo} onClick={doUndo}>
            <Icon name="undo" />
          </Btn>
          <Btn label="Redo (⇧⌘Z)" disabled={!hist.redo} onClick={doRedo}>
            <Icon name="redo" />
          </Btn>
        </div>
        <div className={`flex items-center p-0.5 ${ISLAND}`} style={{ boxShadow: LIFT }}>
          <Btn label="Snap to grid (G)" on={snapOn} onClick={() => setSnapOn((s) => !s)}>
            <Icon name="grid" />
          </Btn>
          <Btn
            label="Export"
            onClick={() => {
              const r = root.current!.getBoundingClientRect();
              cm.at(r.left + 12, r.bottom - 120, [
                { label: "Export as PNG", icon: "image", onSelect: () => void exportAs("png") },
                { label: "Export as SVG", icon: "download", onSelect: () => void exportAs("svg") },
              ]);
            }}
          >
            <Icon name="download" />
          </Btn>
        </div>
      </div>

      <input
        ref={files}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void addImages(e.target.files);
          e.target.value = "";
          setTool("select");
        }}
      />
      <input
        ref={anyFiles}
        type="file"
        multiple
        hidden
        aria-label="Add files"
        onChange={(e) => {
          if (e.target.files) void addAny(e.target.files);
          e.target.value = "";
        }}
      />
      {viewing && stored.get(viewing) && <FileLightbox id={viewing} rec={stored.get(viewing)!.data} onClose={() => setViewing(null)} onOpenPdf={onOpenPdf} />}
      {cm.menu}
    </div>
  );
}
