import { useState, useRef, type PointerEvent } from "react";
import { bounds, contains, transformGroup } from "./geometry";
import type { Point, Mark } from "./model";
export function Lasso({
  marks,
  selected,
  select,
  commit,
  point,
  penOnly,
}: {
  marks: Mark[];
  selected: Mark[];
  select: (ids: string[]) => void;
  commit: (m: Mark[]) => void;
  point: (e: PointerEvent) => Point;
  penOnly: boolean;
}) {
  const [path, trace] = useState<Point[]>([]);
  const gesture = useRef<{ id: number; start: Point; mode: string; group: Mark[] } | null>(null);
  const [preview, show] = useState<Mark[]>();
  const { x, y, right, bottom } = bounds(preview ?? selected);
  return (
    <g
      fill="transparent"
      stroke="#645ad5"
      strokeWidth={3}
      onPointerDown={(e) => {
        if (!e.isPrimary || (penOnly && e.pointerType === "touch") || gesture.current) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const mode = (e.target as SVGElement).dataset.mode || "select";
        const start = point(e);
        gesture.current = { start, id: e.pointerId, mode, group: selected };
        if (mode === "select") {
          select([]);
          trace([start]);
        }
      }}
      onPointerMove={(e) => {
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        const p = point(e);
        if (g.mode === "select") trace((old) => [...old, p]);
        else if (g.mode === "move") show(transformGroup(g.group, p[0] - g.start[0], p[1] - g.start[1]));
        else
          show(
            transformGroup(
              g.group,
              0,
              0,
              Math.max(0.1, Math.hypot(p[0] - x, p[1] - y) / Math.max(1, Math.hypot(g.start[0] - x, g.start[1] - y))),
            ),
          );
      }}
      onPointerCancel={() => {
        gesture.current = null;
        trace([]);
        show(undefined);
      }}
      onPointerUp={(e) => {
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        if (g.mode === "select") select(marks.filter((m) => m.points?.some((p) => contains(path, p))).map((m) => m.id));
        else if (preview) commit(preview);
        gesture.current = null;
        trace([]);
        show(undefined);
      }}
    >
      <rect width="1000" height="1000" stroke="none" style={{ cursor: "crosshair" }} />
      {path.length > 1 && <polygon points={path.map((p) => p.join(",")).join(" ")} fill="#7062ed21" strokeDasharray="6 4" />}
      {!!selected.length && (
        <>
          <rect
            data-mode="move"
            x={x - 9}
            y={y - 9}
            width={right - x + 18}
            height={bottom - y + 18}
            fill="#7062ed19"
            strokeDasharray="8 4"
            style={{ cursor: "move" }}
          />
          <circle data-mode="scale" cx={right} cy={bottom} r="13" fill="white" style={{ cursor: "nwse-resize" }} />
        </>
      )}
    </g>
  );
}
