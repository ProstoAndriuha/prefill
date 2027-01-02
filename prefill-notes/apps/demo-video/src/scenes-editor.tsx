import { Noise, tween, typed } from "./fx";
import { C, Crumb, MONO, SaveState, TopBar, TypeSwitch } from "./ui";
import { Shell } from "./scenes-shell";
import { PARA, EDITOR_SAVE, INSERT, EmbeddedCanvas, SLASH, CanvasPicker } from "./scenes-embed";

export function Editor({ f }: { f: number }) {
  const S = EDITOR_SAVE;
  const title = typed("Postgres index notes", f, 6, 26);
  const para = typed(PARA, f, 44, 56);
  const slashText = typed("/embed", f, 134, 14);
  const typingTitle = f >= 6 && title.length < 20;
  const typingPara = f >= 44 && para.length < PARA.length;
  const inserted = f >= INSERT;
  const menuOpen = f >= 134 && f < 158;
  const pickerOpen = f >= 158 && !inserted;
  const filtered = slashText.length > 2 ? SLASH.filter(([n]) => n.toLowerCase().startsWith(slashText.slice(1))) : SLASH;
  const enter = f >= 152;
  const noise =
    f < S.covered ? tween(f, [S.start, S.covered], [0, 1]) : tween(f, [S.reveal, S.done], [1, 0]);
  const status = f < 6 ? "Saved" : f < S.start ? "Editing" : f < S.done ? "Encrypting…" : "Saved";
  const cursor = <span style={{ display: "inline-block", width: 8, height: "0.95em", background: C.ink, verticalAlign: "-0.12em", marginLeft: 2 }} />;

  return (
    <Shell active="postgres">
      <TopBar right={<><SaveState label={status} /><TypeSwitch canvas={false} /></>}>
        <Crumb book="Research log" page={title || "Untitled"} />
      </TopBar>
      <main style={{ flex: 1, display: "flex", justifyContent: "center", padding: "44px 40px" }}>
        <div style={{ position: "relative", width: 700, height: 600 }}>
          <article style={{ width: 700 }}>
            <div style={{ fontFamily: MONO, fontSize: 12, color: C.muted, marginBottom: 12 }}>Research log · text page</div>
            <div style={{ fontSize: 36, lineHeight: 1.15, fontWeight: 700, letterSpacing: "-.02em", minHeight: 42 }}>
              {title || <span style={{ color: C.faint }}>Untitled</span>}
              {typingTitle && cursor}
            </div>
            <div style={{ display: "flex", gap: 8, margin: "16px 0 26px", opacity: f >= 36 ? 1 : 0 }}>
              {["#postgres", "#perf"].map((t) => (
                <span key={t} style={{ font: `500 12px ${MONO}`, border: `1px solid ${C.ink}`, padding: "3px 8px", background: C.white }}>
                  {t}
                </span>
              ))}
            </div>
            <div style={{ fontSize: 16.5, lineHeight: 1.7, color: "#1C1B19" }}>
              <p style={{ margin: "0 0 18px", minHeight: 56 }}>
                {para}
                {typingPara && cursor}
              </p>
              <div style={{ position: "relative", minHeight: 30 }}>
                {f >= 134 && f < 158 && (
                  <p style={{ margin: 0, color: C.muted }}>
                    {slashText}
                    {cursor}
                  </p>
                )}
                {pickerOpen && <p style={{ margin: 0, color: C.faint }}>Embedding a canvas…</p>}
                {pickerOpen && <CanvasPicker f={f} />}
                {menuOpen && (
                  <div
                    style={{
                      position: "absolute",
                      top: 34,
                      left: 0,
                      width: 240,
                      border: `1px solid ${C.ink}`,
                      background: C.white,
                      boxShadow: `3px 3px 0 ${C.ink}`,
                      padding: 4,
                      zIndex: 5,
                    }}
                  >
                    {filtered.map(([n, icon], i) => {
                      const on = i === 0;
                      return (
                        <div
                          key={n}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            padding: "7px 10px",
                            fontSize: 14,
                            background: on ? (enter ? C.ink : C.sel) : "transparent",
                            color: on && enter ? C.paper : C.ink,
                          }}
                        >
                          <span style={{ fontFamily: MONO, fontSize: 12, width: 20 }}>{icon}</span>
                          {n}
                        </div>
                      );
                    })}
                  </div>
                )}
                {inserted && <EmbeddedCanvas f={f - INSERT} />}
              </div>
            </div>
          </article>
          <Noise progress={noise} width={720} height={600} cell={8} seed={3} />
        </div>
      </main>
    </Shell>
  );
}
