import * as D from "../notes/draw";
import type { Pt } from "../notes/draw";

import { Corner, INK, PAPER, ACCENT, CURSOR, sizeCss } from "./canvas-tools";
import type { useCanvasController } from "./useCanvasController";

export function CanvasArtwork({ c }: { c: ReturnType<typeof useCanvasController> }) {
  const {
    doc,
    view,
    sel,
    draft,
    marquee,
    hover,
    edit,
    setEdit,
    ready,
    drag,
    only,
    finishEdit,
    bounds,
    all,
    handle,
    ghost,
    renderEl,
    arrows,
    selBounds,
    group,
    resizable,
  } = c;
  return (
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
  );
}
