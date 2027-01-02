import { steps, tween, typed } from "./fx";
import { C, DITHER, Kbd, MONO } from "./ui";

export const PARA =
  "The pages list query was doing a sequential scan. Plan: a composite index on (notebook_id, updated_at), then compare p95 with the same k6 run.";

export const EDITOR_SAVE = { start: 300, covered: 314, reveal: 328, done: 346 };

export const INSERT = 200;

export const EMBED = { x: 502, y: 340, w: 700, h: 236 };

export const EMBED_DRAG = { start: 262, end: 284 };

export function MiniNode({ f, at, x, y, title, dark }: { f: number; at: number; x: number; y: number; title: string; dark?: boolean }) {
  const p = steps(tween(f, [at, at + 6], [0, 1]), 3);
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        width: 150,
        height: 48,
        boxSizing: "border-box",
        padding: "0 14px",
        display: "flex",
        alignItems: "center",
        fontSize: 14,
        fontWeight: 600,
        border: `1px solid ${C.ink}`,
        background: dark ? C.ink : C.white,
        color: dark ? C.paper : C.ink,
        boxShadow: `2px 2px 0 ${C.ink}`,
        opacity: p > 0 ? 1 : 0,
        scale: 0.85 + 0.15 * p,
      }}
    >
      {title}
    </div>
  );
}

export function EmbeddedCanvas({ f }: { f: number }) {
  // f is local to the moment the block is inserted.
  const grow = steps(tween(f, [0, 8], [0, 1]), 4);
  const drag = tween(f, [EMBED_DRAG.start - INSERT, EMBED_DRAG.end - INSERT], [0, 1]);
  const line = tween(f, [30, 46], [0, 1]);
  const edge = (at: number) => 1 - tween(f, [at, at + 10], [0, 1]);
  const px = 400 + drag * 36;
  const py = 132 + drag * 10;
  return (
    <div
      style={{
        position: "relative",
        height: (EMBED.h) * grow,
        overflow: "hidden",
        border: `1px solid ${C.ink}`,
        background: C.white,
        boxShadow: `3px 3px 0 ${C.ink}`,
        opacity: grow > 0 ? 1 : 0,
      }}
    >
      <div
        style={{
          height: 34,
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 12px",
          borderBottom: `1px solid ${C.ink}`,
          fontSize: 13,
          background: C.paper,
        }}
      >
        <svg width={12} height={12} viewBox="0 0 8 8" shapeRendering="crispEdges">
          <path d="M0 0h8v8H0zM1 1v6h6V1zM2 4h1v1H2zM4 2h1v1H4zM5 5h1v1H5z" fill={C.ink} fillRule="evenodd" />
        </svg>
        <span style={{ fontWeight: 600 }}>Sync architecture</span>
        <span style={{ fontFamily: MONO, fontSize: 11, color: C.muted }}>canvas</span>
        <span style={{ marginLeft: "auto", fontFamily: MONO, fontSize: 11, color: C.muted }}>Open full canvas ↗</span>
      </div>
      <div
        style={{
          position: "absolute",
          inset: "34px 0 0 0",
          backgroundImage: "radial-gradient(#B4B0A7 1px,transparent 1.4px)",
          backgroundSize: "14px 14px",
        }}
      >
        <div style={{ position: "absolute", left: 340, top: 10, height: 180 * line, borderLeft: `2px dashed ${C.ink}` }} />
        <svg width={700} height={200} style={{ position: "absolute", inset: 0 }} shapeRendering="crispEdges">
          <g stroke={C.ink} strokeWidth={2} fill="none">
            <path d="M190 54H396" pathLength={1} strokeDasharray="1" strokeDashoffset={edge(34)} />
            <path d="M115 78V128" pathLength={1} strokeDasharray="1" strokeDashoffset={edge(40)} />
            <path d={`M475 78V${py}`} strokeDasharray="1" pathLength={1} strokeDashoffset={edge(46)} />
          </g>
        </svg>
        <MiniNode f={f} at={10} x={40} y={30} title="Browser" />
        <MiniNode f={f} at={16} x={40} y={132} title="Crypto worker" dark />
        <MiniNode f={f} at={22} x={400} y={30} title="Axum API" />
        <MiniNode f={f} at={28} x={px} y={py} title="Postgres" />
      </div>
    </div>
  );
}

export const SLASH = [
  ["Heading", "#"],
  ["Checklist", "[ ]"],
  ["Embed canvas", "▦"],
  ["Embed image", "▣"],
  ["New canvas", "+"],
];

export const CANVASES: [string, string, string][] = [
  ["Sync architecture", "Research log", "check"],
  ["System overview", "System design", "big"],
  ["Deploy flow", "System design", "diag"],
  ["Kitchen layout", "Recipes", "fine"],
];

export function CanvasPicker({ f }: { f: number }) {
  // f is editor-local
  const q = typed("sync", f, 166, 10);
  const done = "Sync architecture";
  const list = q ? CANVASES.filter(([t]) => t.toLowerCase().includes(q)) : CANVASES;
  const ghost = q.length >= 2 && done.toLowerCase().startsWith(q) ? done.slice(q.length) : "";
  const enter = f >= 192;
  return (
    <div
      style={{
        position: "absolute",
        top: 34,
        left: 0,
        width: 420,
        border: `1px solid ${C.ink}`,
        background: C.white,
        boxShadow: `4px 4px 0 ${C.ink}`,
        zIndex: 6,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "11px 14px", borderBottom: `1px solid ${C.hair}`, fontSize: 15 }}>
        <span style={{ color: C.muted, fontFamily: MONO, fontSize: 12 }}>Embed canvas</span>
        <span style={{ color: C.faint }}>›</span>
        <span>
          {q || <span style={{ color: C.faint }}>Search canvases</span>}
          <span style={{ display: "inline-block", width: 7, height: 17, background: C.ink, verticalAlign: "-3px" }} />
          <span style={{ color: C.faint }}>{ghost}</span>
        </span>
        {ghost && <Kbd style={{ marginLeft: "auto", color: C.muted }}>Tab</Kbd>}
      </div>
      <div style={{ padding: 4 }}>
        {list.map(([t, nb, tex], i) => {
          const on = i === 0;
          return (
            <div
              key={t}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "8px 10px",
                fontSize: 14,
                background: on ? (enter ? C.ink : C.sel) : "transparent",
                color: on && enter ? C.paper : C.ink,
                boxShadow: on ? `inset 3px 0 0 ${C.ink}` : "none",
              }}
            >
              <span style={{ width: 34, height: 24, border: `1px solid ${on && enter ? C.paper : C.ink}`, background: C.paper, ...DITHER[tex] }} />
              <span style={{ flex: 1 }}>{t}</span>
              <span style={{ fontFamily: MONO, fontSize: 11, color: on && enter ? C.paper : C.muted }}>{nb}</span>
            </div>
          );
        })}
        <div style={{ padding: "8px 10px", fontSize: 13.5, color: C.muted, borderTop: `1px dashed ${C.hair}`, marginTop: 4 }}>+ New canvas</div>
      </div>
    </div>
  );
}
