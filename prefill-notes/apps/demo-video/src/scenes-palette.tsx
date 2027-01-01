import { steps, tween, typed } from "./fx";
import { C, DITHER, Kbd, MONO } from "./ui";
import { W } from "./scenes-shell";
import { Editor } from "./scenes-editor";

export function Palette({ f }: { f: number }) {
  const q = typed("sync", f, 12, 10);
  const open = steps(tween(f, [0, 6], [0, 1]), 3);
  const all = [
    ["Postgres index notes", "Research log"],
    ["Lifetimes, finally", "Rust learnings"],
    ["Sync architecture", "Research log"],
    ["Notes on sync conflicts", "Reading notes"],
  ];
  const results = q.length >= 2 ? all.filter(([t]) => t.toLowerCase().includes(q)) : all;
  const enter = f >= 54;
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <Editor f={359} />
      <div style={{ position: "absolute", inset: 0, opacity: 0.12 * open, ...DITHER.check }} />
      <div
        style={{
          position: "absolute",
          left: 264 + (W - 264 - 640) / 2,
          top: 150,
          width: 640,
          opacity: open,
          translate: `0 ${(1 - open) * 8}px`,
          border: `1px solid ${C.ink}`,
          background: C.white,
          boxShadow: `5px 5px 0 ${C.ink}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 18px", borderBottom: `1px solid ${C.hair}`, fontSize: 18 }}>
          <span style={{ color: C.muted }}>›</span>
          <span>{q || <span style={{ color: C.faint }}>Search notes and commands</span>}</span>
          <span style={{ display: "inline-block", width: 9, height: 20, background: C.ink, marginLeft: -6, opacity: Math.floor(f / 8) % 2 ? 0 : 1 }} />
        </div>
        <div style={{ padding: 6 }}>
          {results.map(([t, nb], i) => {
            const on = i === 0;
            return (
              <div
                key={t}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "11px 12px",
                  fontSize: 15,
                  background: on ? (enter ? C.ink : C.sel) : "transparent",
                  color: on && enter ? C.paper : C.ink,
                  boxShadow: on ? `inset 3px 0 0 ${C.ink}` : "none",
                }}
              >
                <span>{t}</span>
                <span style={{ fontFamily: MONO, fontSize: 12, color: on && enter ? C.paper : C.muted }}>{nb}</span>
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", borderTop: `1px solid ${C.hair}`, padding: "9px 18px", fontFamily: MONO, fontSize: 12, color: C.muted }}>
          <span>searched on this device</span>
          <span>
            <Kbd>↵</Kbd> open
          </span>
        </div>
      </div>
    </div>
  );
}
