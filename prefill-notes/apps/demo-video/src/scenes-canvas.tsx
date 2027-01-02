import { steps, tween, typed } from "./fx";
import { C, Crumb, DITHER, MONO, SaveState, TopBar, TypeSwitch } from "./ui";
import { H, Shell } from "./scenes-shell";

export function Node({
  f,
  at,
  x,
  y,
  w = 200,
  title,
  sub,
  dark,
  dashed,
}: {
  f: number;
  at: number;
  x: number;
  y: number;
  w?: number;
  title: string;
  sub: string;
  dark?: boolean;
  dashed?: boolean;
}) {
  const p = steps(tween(f, [at, at + 8], [0, 1]), 4);
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        width: w,
        height: 90,
        boxSizing: "border-box",
        padding: "14px 16px",
        border: `1px ${dashed ? "dashed" : "solid"} ${C.ink}`,
        background: dark ? C.ink : C.white,
        color: dark ? C.paper : C.ink,
        boxShadow: dashed ? "none" : `3px 3px 0 ${C.ink}`,
        opacity: p > 0 ? 1 : 0,
        scale: 0.85 + 0.15 * p,
      }}
    >
      <div style={{ fontWeight: 600, fontSize: 16 }}>{title}</div>
      <div style={{ fontFamily: MONO, fontSize: 12, marginTop: 6, color: dark ? "#CFCCC4" : C.muted }}>{sub}</div>
    </div>
  );
}

export function CanvasPage({ f }: { f: number }) {
  const line = tween(f, [40, 60], [0, 1]);
  const edge = (at: number) => 1 - tween(f, [at, at + 12], [0, 1]);
  const stickyIn = steps(tween(f, [92, 98], [0, 1]), 3);
  const note = typed("Keys never cross the dashed line.", f, 102, 30);
  const sx = 300;
  const sy = 520;
  return (
    <Shell active="sync">
      <TopBar right={<><SaveState label="Saved" /><TypeSwitch canvas /></>}>
        <Crumb book="Research log" page="Sync architecture" />
      </TopBar>
      <main
        style={{
          flex: 1,
          position: "relative",
          overflow: "hidden",
          backgroundImage: "radial-gradient(#B4B0A7 1px,transparent 1.4px)",
          backgroundSize: "16px 16px",
        }}
      >
        <div
          style={{
            position: "absolute",
            left: "50%",
            translate: "-50% 0",
            top: 16,
            display: "flex",
            gap: 2,
            padding: 3,
            border: `1px solid ${C.ink}`,
            background: C.white,
            boxShadow: `3px 3px 0 ${C.ink}`,
            fontFamily: MONO,
            fontSize: 12,
          }}
        >
          {["V", "H", "R", "A", "P", "T", "S", "I"].map((k, i) => (
            <span
              key={k}
              style={{
                width: 34,
                height: 30,
                display: "grid",
                placeItems: "center",
                background: (f < 72 ? i === 0 : i === 6) ? C.ink : "transparent",
                color: (f < 72 ? i === 0 : i === 6) ? C.paper : C.ink,
              }}
            >
              {k}
            </span>
          ))}
        </div>

        <span style={{ position: "absolute", left: 330, top: 92, fontSize: 12, fontWeight: 600, color: C.muted, opacity: line }}>
          Client · readable
        </span>
        <span style={{ position: "absolute", left: 590, top: 92, fontSize: 12, fontWeight: 600, opacity: line }}>
          Server · ciphertext only
        </span>
        <div style={{ position: "absolute", left: 570, top: 84, height: 640 * line, borderLeft: `2px dashed ${C.ink}` }} />

        <svg width={1176} height={848} style={{ position: "absolute", inset: 0 }} shapeRendering="crispEdges">
          <g stroke={C.ink} strokeWidth={2} fill="none">
            <path d="M320 215H654" pathLength={1} strokeDasharray="1" strokeDashoffset={edge(44)} />
            <path d="M220 260V336" pathLength={1} strokeDasharray="1" strokeDashoffset={edge(50)} />
            <path d="M770 260V336" pathLength={1} strokeDasharray="1" strokeDashoffset={edge(56)} />
            <path d="M870 215H1030V336" pathLength={1} strokeDasharray="1" strokeDashoffset={edge(62)} />
          </g>
        </svg>
        <span style={{ position: "absolute", left: 390, top: 204, fontFamily: MONO, fontSize: 11.5, background: C.paper, padding: "0 6px", opacity: f >= 56 ? 1 : 0 }}>
          HTTPS · ciphertext
        </span>

        <Node f={f} at={4} x={120} y={170} title="Browser" sub="React SPA" />
        <Node f={f} at={12} x={120} y={350} title="Crypto worker" sub="libsodium · keys in memory" dark />
        <Node f={f} at={20} x={670} y={170} title="Axum API" sub="auth · records · sync" />
        <Node f={f} at={28} x={670} y={350} title="Postgres" sub="encrypted records" />
        <Node f={f} at={36} x={940} y={350} w={180} title="R2 blobs" sub="photos, attachments" dashed />

        <div
          style={{
            position: "absolute",
            left: sx,
            top: sy,
            width: 250,
            border: `1px solid ${C.ink}`,
            background: C.white,
            boxShadow: `3px 3px 0 ${C.ink}`,
            rotate: "-1.5deg",
            opacity: stickyIn > 0 ? 1 : 0,
            scale: 0.9 + 0.1 * stickyIn,
          }}
        >
          <div style={{ height: 10, borderBottom: `1px solid ${C.ink}`, ...DITHER.check }} />
          <div style={{ padding: "12px 14px", fontSize: 15, lineHeight: 1.5, fontWeight: 500, minHeight: 45 }}>
            {note}
            {f >= 98 && f < 140 && (
              <span style={{ display: "inline-block", width: 7, height: 16, background: C.ink, verticalAlign: "-2px", marginLeft: 1 }} />
            )}
          </div>
        </div>

        <div style={{ position: "absolute", left: 20, bottom: 20, display: "flex", alignItems: "center", border: `1px solid ${C.ink}`, background: C.white, fontFamily: MONO, fontSize: 12 }}>
          <span style={{ width: 34, height: 34, display: "grid", placeItems: "center", borderRight: `1px solid ${C.ink}` }}>−</span>
          <span style={{ padding: "0 12px" }}>100%</span>
          <span style={{ width: 34, height: 34, display: "grid", placeItems: "center", borderLeft: `1px solid ${C.ink}` }}>+</span>
        </div>
      </main>
    </Shell>
  );
}
