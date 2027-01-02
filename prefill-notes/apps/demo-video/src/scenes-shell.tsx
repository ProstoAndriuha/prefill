import type { CSSProperties, ReactNode } from "react";
import { BOOKS, Btn, C, DITHER, Kbd, MONO, Sidebar, TopBar } from "./ui";

export const W = 1440;

export const H = 900;

export function Shell({ active, children }: { active: "shelf" | "postgres" | "sync"; children: ReactNode }) {
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", background: C.paper }}>
      <Sidebar active={active} />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", position: "relative" }}>{children}</div>
    </div>
  );
}

export const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  background: C.white,
  border: `1px solid ${C.ink}`,
  boxShadow: `3px 3px 0 ${C.ink}`,
};

export const CONTINUE = [
  ["Research log · text", "Postgres index notes", "The pages list query was doing a sequential scan…", "edited 2 min ago"],
  ["Research log · canvas", "Sync architecture", "Browser, crypto worker, Axum API, Postgres, R2.", "edited 1 hour ago"],
  ["Rust learnings · text", "Lifetimes, finally", "A reference can't outlive the value it points to.", "edited yesterday"],
];

export function Shelf({ f, pressed = -1 }: { f: number; pressed?: number }) {
  return (
    <Shell active="shelf">
      <TopBar
        right={
          <>
            <Btn>New notebook</Btn>
            <Btn primary>
              New page <Kbd>C</Kbd>
            </Btn>
          </>
        }
      >
        <span style={{ fontWeight: 600 }}>Shelf</span>
      </TopBar>
      <main style={{ padding: "36px 40px", display: "flex", flexDirection: "column", gap: 36 }}>
        <div>
          <div style={{ fontSize: 28, fontWeight: 600, letterSpacing: "-.02em" }}>Good evening</div>
          <div style={{ fontFamily: MONO, fontSize: 13, color: C.muted, marginTop: 8 }}>
            6 notebooks · 214 pages · encrypted on this device
          </div>
        </div>
        <section>
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 14 }}>Continue where you left off</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 20 }}>
            {CONTINUE.map(([meta, title, body, when]) => (
              <div key={title} style={{ ...card, padding: "16px 18px", gap: 8 }}>
                <span style={{ fontFamily: MONO, fontSize: 12, color: C.muted }}>{meta}</span>
                <span style={{ fontSize: 16, fontWeight: 600 }}>{title}</span>
                <span style={{ fontSize: 14, lineHeight: 1.5, color: C.muted }}>{body}</span>
                <span style={{ fontFamily: MONO, fontSize: 12, color: C.muted }}>{when}</span>
              </div>
            ))}
          </div>
        </section>
        <section>
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 14 }}>Notebooks</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 18 }}>
            {BOOKS.map((b, i) => {
              const down = i === 0 && f >= pressed && pressed >= 0;
              return (
                <div
                  key={b.name}
                  style={{
                    ...card,
                    translate: down ? "2px 2px" : "0 0",
                    boxShadow: down ? `1px 1px 0 ${C.ink}` : card.boxShadow,
                  }}
                >
                  <div
                    style={{
                      height: 150,
                      borderBottom: `1px solid ${C.ink}`,
                      padding: 14,
                      display: "flex",
                      alignItems: "flex-end",
                      backgroundColor: C.paper,
                      ...DITHER[b.tex],
                    }}
                  >
                    <div style={{ background: C.white, border: `1px solid ${C.ink}`, padding: "7px 9px", fontWeight: 600, fontSize: 14 }}>
                      {b.name}
                    </div>
                  </div>
                  <div style={{ fontFamily: MONO, display: "flex", justifyContent: "space-between", padding: "9px 11px", fontSize: 12, color: C.muted }}>
                    <span>{b.count} pages</span>
                    <span>{b.when}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </Shell>
  );
}
