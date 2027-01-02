import * as pdfjs from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { COLORS, id, type Tool, type Marks } from "./pdf-reader.model";

type Size = { w: number; h: number };

export function PdfPage({ pdf, n, fit, zoom, tool, color, ink, marks, scroller }: { pdf: pdfjs.PDFDocumentProxy; n: number; fit: number; zoom: number; tool: Tool; color: string; ink: string; marks: Marks; scroller: React.RefObject<HTMLDivElement | null> }) {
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
