import { useState } from "react";
import type { Mark, Point } from "./model";
export function Sketch({ mark, save, color }: { mark: Mark; color: string; save: (m: Mark) => void }) {
  const [line, draw] = useState<Point[]>([]);
  const strokes = mark.sketch ?? [];
  return (
    <div>
      <svg
        aria-label="Sketch pad"
        className="bk-sketch"
        viewBox="0 0 400 270"
        onPointerDown={(e) => {
          if (!e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          draw([position(e)]);
        }}
        onPointerMove={(e) => {
          if (e.isPrimary && line.length) draw([...line, position(e)]);
        }}
        onPointerUp={() => {
          if (line.length) save({ ...mark, sketch: [...strokes, { line, color }] });
          draw([]);
        }}
        onPointerCancel={() => draw([])}
      >
        {[...strokes, { color, line }].map((s, n) => (
          <polyline
            key={n}
            stroke={s.color}
            strokeWidth={3}
            fill="none"
            strokeLinecap="round"
            points={s.line.map((p) => p.join(",")).join(" ")}
          />
        ))}
      </svg>
      <button disabled={!strokes.length} onClick={() => save({ ...mark, sketch: strokes.slice(0, -1) })}>
        Undo stroke
      </button>
    </div>
  );
}
function position(e: React.PointerEvent<SVGSVGElement>): Point {
  const r = e.currentTarget.getBoundingClientRect();
  return [Math.round(((e.clientX - r.left) * 400) / r.width), Math.round(((e.clientY - r.top) * 270) / r.height)];
}
