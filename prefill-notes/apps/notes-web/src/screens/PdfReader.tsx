import * as pdfjs from "pdfjs-dist";
import "pdfjs-dist/web/pdf_viewer.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fileBytes, parsePdf, serializePdf, type PdfMark } from "../notes/files";
import type { Entry, FileRec, Page } from "../notes/types";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

type Tool = "text" | "highlight" | "pen" | "note" | "erase";
const COLORS = ["#ffe066", "#8ce99a", "#74c0fc", "#ffa8a8", "#d0bfff"];
const INKS = ["#e03131", "#1971c2", "#2f9e44", "#000000"];
const TOOLS: { tool: Tool; label: string; key: string }[] = [
  { tool: "text", label: "Select text", key: "V" },
  { tool: "highlight", label: "Highlight", key: "H" },
  { tool: "pen", label: "Pen", key: "P" },
  { tool: "note", label: "Note", key: "N" },
  { tool: "erase", label: "Erase", key: "E" },
];
const id = () => crypto.randomUUID();

type Marks = {
  all: PdfMark[];
  add: (m: PdfMark) => void;
  remove: (id: string) => void;
  setNote: (id: string, text: string) => void;
};

/** A PDF page: read it, highlight text, draw on it, pin notes. Everything is kept in the page's encrypted body. */
export function PdfReader({ page, files, onChange }: { page: Entry<Page>; files: Map<string, Entry<FileRec>>; onChange: (patch: Partial<Pick<Page, "body">>) => void }) {
  const doc = useMemo(() => parsePdf(page.data.body), [page.data.body]);
  const rec = files.get(doc.file)?.data;
  const [pdf, setPdf] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<Tool>("text");
  const [color, setColor] = useState(COLORS[0]);
  const [ink, setInk] = useState(INKS[0]);
  const [current, setCurrent] = useState(1);
  const [panel, setPanel] = useState(false);
  const [width, setWidth] = useState(800);
  const scroller = useRef<HTMLDivElement>(null);
  const bodyRef = useRef(doc);
  bodyRef.current = doc;

  // The marks are the page body; every change writes the whole thing back.
  const marks: Marks = {
    all: doc.marks,
    add: (m) => onChange({ body: serializePdf({ ...bodyRef.current, marks: [...bodyRef.current.marks, m] }) }),
    remove: (mid) => onChange({ body: serializePdf({ ...bodyRef.current, marks: bodyRef.current.marks.filter((m) => m.id !== mid) }) }),
    setNote: (mid, text) => onChange({ body: serializePdf({ ...bodyRef.current, marks: bodyRef.current.marks.map((m) => (m.id === mid && m.t === "note" ? { ...m, text } : m)) }) }),
  };

  useEffect(() => {
    if (!rec) return;
    let live = true;
    let task: pdfjs.PDFDocumentLoadingTask | null = null;
    setError(null);
    void (async () => {
      try {
        // It is only ever displayed: no scripts from the PDF run here.
        task = pdfjs.getDocument({ data: await fileBytes(doc.file, rec) });
        const loaded = await task.promise;
        if (live) setPdf(loaded);
      } catch {
        if (live) setError("This PDF couldn't be opened. It may be damaged or password-protected.");
      }
    })();
    return () => {
      live = false;
      void task?.destroy();
    };
  }, [rec]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [pdf]);

  // Which page is in view, for the counter.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !pdf) return;
    const onScroll = () => {
      const mid = el.getBoundingClientRect().top + el.clientHeight / 3;
      const pages = [...el.querySelectorAll<HTMLElement>("[data-pdf-page]")];
      const hit = pages.findIndex((p) => p.getBoundingClientRect().bottom > mid);
      setCurrent(hit < 0 ? pages.length : hit + 1);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [pdf]);

  const go = useCallback((n: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-pdf-page="${n}"]`);
    el?.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!scroller.current?.contains(document.activeElement) && document.activeElement !== document.body) return;
      const hit = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (hit) setTool(hit.tool);
      else if (e.key === "+" || e.key === "=") setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)));
      else if (e.key === "-") setZoom((z) => Math.max(0.4, +(z - 0.1).toFixed(2)));
      else if (e.key === "0") setZoom(1);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  if (!rec) return <Centered>The file for this PDF isn't here (yet). It may still be syncing.</Centered>;
  if (error) return <Centered>{error}</Centered>;
  if (!pdf) return <Centered>Opening the PDF…</Centered>;

  // The observer already reports the space left after the marks pane.
  const fit = Math.max(120, width - 48);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="toolbar" aria-label="PDF tools" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-hair bg-paper px-3 py-1.5 text-[13px]">
        <div role="group" aria-label="Tool" className="flex border border-ink">
          {TOOLS.map((t) => (
            <button key={t.tool} type="button" aria-pressed={tool === t.tool} title={`${t.label} (${t.key})`} onClick={() => setTool(t.tool)} className={`px-2 py-1 font-medium ${tool === t.tool ? "bg-ink text-paper" : "hover:bg-hair"}`}>
              {t.label}
            </button>
          ))}
        </div>
        <Swatches label={tool === "pen" ? "Pen colour" : "Highlight colour"} colors={tool === "pen" ? INKS : COLORS} value={tool === "pen" ? ink : color} onPick={tool === "pen" ? setInk : setColor} />
        <span className="mx-1 hidden h-5 w-px bg-hair sm:block" />
        <label className="flex items-center gap-1 font-mono text-[12px]">
          <input
            aria-label="Page"
            type="number"
            min={1}
            max={pdf.numPages}
            value={current}
            onChange={(e) => go(Math.min(pdf.numPages, Math.max(1, Number(e.target.value) || 1)))}
            className="w-12 border border-hair bg-transparent px-1 py-0.5 text-center"
          />
          / {pdf.numPages}
        </label>
        <div className="flex items-center gap-1 font-mono text-[12px]">
          <button type="button" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.1).toFixed(2)))} className="border border-hair px-2 py-0.5 hover:border-ink">
            −
          </button>
          <button type="button" aria-label="Reset zoom" onClick={() => setZoom(1)} className="min-w-12 border border-hair px-1 py-0.5 hover:border-ink">
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)))} className="border border-hair px-2 py-0.5 hover:border-ink">
            +
          </button>
        </div>
        <button type="button" aria-pressed={panel} onClick={() => setPanel((p) => !p)} className={`ml-auto border px-2 py-1 font-medium ${panel ? "border-ink bg-ink text-paper" : "border-hair hover:border-ink"}`}>
          Marks ({marks.all.length})
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div ref={scroller} tabIndex={-1} className="min-w-0 flex-1 overflow-auto bg-side p-6 outline-none">
          <div className="mx-auto flex w-fit flex-col gap-4">
            {Array.from({ length: pdf.numPages }, (_, i) => (
              <PdfPage key={i} pdf={pdf} n={i + 1} fit={fit} zoom={zoom} tool={tool} color={color} ink={ink} marks={marks} scroller={scroller} />
            ))}
          </div>
        </div>
        {panel && <MarksPanel marks={marks} go={go} />}
      </div>
    </div>
  );
}

const Centered = ({ children }: { children: React.ReactNode }) => <div className="grid h-full min-h-[40dvh] place-items-center p-6 text-center font-mono text-[12px] text-muted">{children}</div>;

function Swatches({ label, colors, value, onPick }: { label: string; colors: string[]; value: string; onPick: (c: string) => void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1">
      {colors.map((c) => (
        <button key={c} type="button" aria-label={c} aria-pressed={value === c} onClick={() => onPick(c)} className="size-5 border" style={{ background: c, borderColor: value === c ? "var(--color-ink)" : "rgba(0,0,0,.2)", outline: value === c ? "2px solid var(--color-ink)" : undefined, outlineOffset: 1 }} />
      ))}
    </div>
  );
}

function MarksPanel({ marks, go }: { marks: Marks; go: (n: number) => void }) {
  const list = marks.all.filter((m) => m.t !== "ink").sort((a, b) => a.page - b.page);
  const inks = marks.all.filter((m) => m.t === "ink").length;
  return (
    <aside aria-label="Marks" className="max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-10 max-md:max-w-[88%] w-[280px] shrink-0 overflow-y-auto border-l border-hair bg-paper p-3">
      <h2 className="m-0 mb-2 text-[13px] font-semibold">Highlights and notes</h2>
      {list.length === 0 && <p className="m-0 text-[13px] text-muted">Nothing yet. Pick Highlight and select some text, or Note and click the page.</p>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {list.map((m) => (
          <li key={m.id} className="border border-hair p-2 text-[13px]">
            <button type="button" onClick={() => go(m.page + 1)} className="mb-1 block font-mono text-[11px] text-muted hover:text-ink">
              Page {m.page + 1}
            </button>
            {m.t === "hl" ? (
              <span className="block leading-snug" style={{ background: m.color + "99" }}>
                {m.text || "(highlight)"}
              </span>
            ) : (
              <span className="block leading-snug">{m.t === "note" ? m.text || "(empty note)" : ""}</span>
            )}
            <button type="button" onClick={() => marks.remove(m.id)} className="mt-1 text-[12px] text-muted underline hover:text-ink">
              Remove
            </button>
          </li>
        ))}
      </ul>
      {inks > 0 && <p className="mt-3 mb-0 font-mono text-[11px] text-muted">{inks} pen stroke{inks === 1 ? "" : "s"} (use Erase to remove)</p>}
    </aside>
  );
}

type Size = { w: number; h: number };

function PdfPage({ pdf, n, fit, zoom, tool, color, ink, marks, scroller }: { pdf: pdfjs.PDFDocumentProxy; n: number; fit: number; zoom: number; tool: Tool; color: string; ink: string; marks: Marks; scroller: React.RefObject<HTMLDivElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [base, setBase] = useState<Size>({ w: 612, h: 792 }); // the page at scale 1, until it is known
  const [near, setNear] = useState(n <= 2);
  const [draft, setDraft] = useState<[number, number][] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const pending = useRef(0);
  const [bar, setBar] = useState<{ x: number; y: number; rects: [number, number, number, number][]; text: string } | null>(null);

  const scale = (fit / base.w) * zoom;
  const w = Math.round(base.w * scale);
  const h = Math.round(base.h * scale);

  // Render only the pages near the screen.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: scroller.current, rootMargin: "1200px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [scroller]);

  useEffect(() => {
    let live = true;
    void pdf.getPage(n).then((p) => {
      if (!live) return;
      const v = p.getViewport({ scale: 1 });
      setBase((b) => (b.w === v.width && b.h === v.height ? b : { w: v.width, h: v.height }));
    });
    return () => {
      live = false;
    };
  }, [pdf, n]);

  useEffect(() => {
    const cv = canvas.current;
    const tl = text.current;
    if (!cv || !tl) return;
    if (!near) {
      cv.width = cv.height = 0; // give the memory back
      tl.replaceChildren();
      return;
    }
    let live = true;
    let render: pdfjs.RenderTask | null = null;
    let layer: pdfjs.TextLayer | null = null;
    void (async () => {
      const p = await pdf.getPage(n);
      if (!live) return;
      const view = p.getViewport({ scale });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.floor(view.width * dpr);
      cv.height = Math.floor(view.height * dpr);
      render = p.render({ canvas: cv, canvasContext: cv.getContext("2d")!, viewport: view, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] });
      try {
        await render.promise;
      } catch {
        return; // cancelled by a newer render
      }
      if (!live) return;
      tl.replaceChildren();
      tl.style.setProperty("--total-scale-factor", String(scale));
      tl.style.setProperty("--scale-factor", String(scale));
      layer = new pdfjs.TextLayer({ textContentSource: p.streamTextContent(), container: tl, viewport: view });
      await layer.render().catch(() => {});
    })();
    return () => {
      live = false;
      render?.cancel();
      layer?.cancel();
    };
  }, [pdf, n, scale, near]);

  const toUnit = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };

  /** What is selected inside this page's text, as page fractions. */
  function selection() {
    const sel = window.getSelection();
    const tl = text.current;
    if (!sel || sel.isCollapsed || !tl || !sel.anchorNode || !tl.contains(sel.anchorNode)) return null;
    const r = box.current!.getBoundingClientRect();
    const rects: [number, number, number, number][] = [];
    const range = sel.getRangeAt(0);
    // A line of text is as tall as its spans; larger boxes are the layer's own blocks and would cover the page.
    let line = 0;
    for (const sp of Array.from(tl.querySelectorAll("span"))) if (range.intersectsNode(sp)) line = Math.max(line, sp.getBoundingClientRect().height);
    for (const c of Array.from(range.getClientRects())) {
      if (c.width < 1 || c.height < 1 || (line && c.height > line * 1.6)) continue;
      rects.push([(c.left - r.left) / r.width, (c.top - r.top) / r.height, c.width / r.width, c.height / r.height]);
    }
    const last = sel.getRangeAt(0).getBoundingClientRect();
    return rects.length ? { rects, text: sel.toString().replace(/\s+/g, " ").trim().slice(0, 600), x: last.right, y: last.bottom } : null;
  }

  function onTextUp() {
    if (tool !== "text" && tool !== "highlight") return;
    const s = selection();
    if (!s) return setBar(null);
    if (tool === "highlight") {
      // a double or triple click ends several times: only the last selection counts
      clearTimeout(pending.current);
      pending.current = window.setTimeout(() => {
        const last = selection();
        if (!last) return;
        marks.add({ id: id(), t: "hl", page: n - 1, color, rects: last.rects, text: last.text });
        window.getSelection()?.removeAllRanges();
      }, 260);
    } else setBar(s);
  }

  // A touch selection ends without a mouseup: after a finger selects (and the handles stop
  // moving), offer the colours the same way. Highlight mode asks too, since handles can be nudged.
  const touched = useRef(false);
  useEffect(() => {
    let t = 0;
    const changed = () => {
      if (!touched.current) return;
      clearTimeout(t);
      t = window.setTimeout(() => {
        const s = selection();
        if (s) setBar(s);
      }, 450);
    };
    document.addEventListener("selectionchange", changed);
    return () => {
      clearTimeout(t);
      document.removeEventListener("selectionchange", changed);
    };
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  function commitBar(c: string) {
    if (!bar) return;
    marks.add({ id: id(), t: "hl", page: n - 1, color: c, rects: bar.rects, text: bar.text });
    window.getSelection()?.removeAllRanges();
    setBar(null);
  }

  const mine = marks.all.filter((m) => m.page === n - 1);
  const drawing = tool === "pen" || tool === "note" || tool === "erase";

  function down(e: React.PointerEvent) {
    if (e.button !== 0) return;
    if (tool === "pen") {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraft([toUnit(e)]);
    } else if (tool === "note" && e.target === e.currentTarget) {
      e.preventDefault(); // keep the new note's text box focused
      const [x, y] = toUnit(e);
      const nid = id();
      marks.add({ id: nid, t: "note", page: n - 1, x, y, text: "" });
      setEditing(nid);
    }
  }
  function move(e: React.PointerEvent) {
    if (draft) setDraft((d) => (d ? [...d, toUnit(e)] : d));
  }
  function up() {
    if (draft && draft.length > 1) marks.add({ id: id(), t: "ink", page: n - 1, color: ink, w: 2.2 / base.w, pts: draft });
    setDraft(null);
  }

  return (
    <div ref={box} data-pdf-page={n} className="relative bg-white shadow-[0_0_0_1px_rgba(0,0,0,.18),0_4px_14px_rgba(0,0,0,.12)]" style={{ width: w, height: h }}>
      <canvas ref={canvas} className="absolute inset-0" style={{ width: w, height: h }} />
      <svg className="pointer-events-none absolute inset-0" viewBox="0 0 1 1" preserveAspectRatio="none" style={{ width: w, height: h, mixBlendMode: "multiply" }} aria-hidden>
        {mine.filter((m) => m.t === "hl").map((m) => m.t === "hl" && m.rects.map((r, i) => <rect key={m.id + i} x={r[0]} y={r[1]} width={r[2]} height={r[3]} fill={m.color} opacity={0.55} />))}
      </svg>
      <div ref={text} className="textLayer absolute inset-0" style={{ width: w, height: h, pointerEvents: drawing ? "none" : "auto" }} onMouseUp={() => !touched.current && onTextUp()} onMouseDown={() => setBar(null)} onPointerDown={(e) => (touched.current = e.pointerType !== "mouse")} />
      <svg
        className="absolute inset-0"
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        style={{ width: w, height: h, pointerEvents: drawing ? "auto" : "none", cursor: tool === "pen" ? "crosshair" : tool === "note" ? "copy" : "default", touchAction: tool === "pen" ? "none" : undefined }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {mine.map((m) =>
          m.t === "ink" ? (
            <polyline key={m.id} points={m.pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={m.color} strokeWidth={m.w * base.w * scale} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" style={{ pointerEvents: tool === "erase" ? "stroke" : "none", cursor: "pointer" }} onClick={() => tool === "erase" && marks.remove(m.id)} />
          ) : null,
        )}
        {draft && <polyline points={draft.map((p) => p.join(",")).join(" ")} fill="none" stroke={ink} strokeWidth={2.2 * scale} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />}
        {tool === "erase" && mine.filter((m) => m.t === "hl").map((m) => m.t === "hl" && m.rects.map((r, i) => <rect key={m.id + i} x={r[0]} y={r[1]} width={r[2]} height={r[3]} fill="transparent" style={{ cursor: "pointer" }} onClick={() => marks.remove(m.id)} />))}
      </svg>
      {mine.map((m) =>
        m.t === "note" ? (
          <div key={m.id} className="absolute z-10" style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%` }}>
            {editing === m.id ? (
              <textarea
                autoFocus
                aria-label="Note"
                defaultValue={m.text}
                placeholder="Note…"
                onBlur={(e) => {
                  marks.setNote(m.id, e.target.value);
                  setEditing(null);
                }}
                onKeyDown={(e) => e.key === "Escape" && (e.target as HTMLTextAreaElement).blur()}
                className="block h-24 w-48 resize border border-ink bg-[#fff3bf] p-1.5 text-[13px] text-black outline-none"
              />
            ) : (
              <button type="button" title={m.text || "Empty note"} onClick={() => (tool === "erase" ? marks.remove(m.id) : setEditing(m.id))} className="grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center border border-black bg-[#ffd43b] font-mono text-[11px] text-black">
                ✎
              </button>
            )}
          </div>
        ) : null,
      )}
      {bar && (
        <div role="group" aria-label="Highlight the selection" className="fixed z-50 flex gap-1 border border-ink bg-paper p-1" style={{ left: Math.max(8, bar.x - 60), top: bar.y + 6 }} onMouseDown={(e) => e.preventDefault()}>
          {COLORS.map((c) => (
            <button key={c} type="button" aria-label={`Highlight ${c}`} onClick={() => commitBar(c)} className="size-6 border border-black/30" style={{ background: c }} />
          ))}
        </div>
      )}
    </div>
  );
}
