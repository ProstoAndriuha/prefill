import { AbsoluteFill, OffthreadVideo, staticFile } from "remotion";
import { typed } from "./fx";
import { APP_META, OriginalCliStage, OriginalFrame, clampTween, type AppId } from "./suite-ui";
import { C, MONO, SANS } from "./ui";
import { CLI_BEATS } from "./suite-beats";

export function OriginalUiClip({ startFrom, endAt }: { startFrom: number; endAt: number }) {
  return (
    <AbsoluteFill style={{ backgroundColor: C.paper }}>
      <OffthreadVideo
        src={staticFile("prefill-original.mp4")}
        startFrom={startFrom}
        endAt={endAt}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
    </AbsoluteFill>
  );
}

export function ProductCliBeat({ app, f }: { app: AppId; f: number }) {
  const spec = CLI_BEATS[app];
  const enter = clampTween(f, [0, 12], [0, 1]);
  return (
    <AbsoluteFill style={{ opacity: enter }}>
      <OriginalFrame app={app} headline={spec.headline} badge="HEADLESS CLI">
        <OriginalCliStage frame={f} command={spec.command} jsonLines={spec.json} caption={spec.caption} />
      </OriginalFrame>
    </AbsoluteFill>
  );
}

export function BooksUiBeat({ f }: { f: number }) {
  const hl = clampTween(f, [44, 104], [0, 1]);
  const noteText = typed("Key idea: keep encryption on the device for both browser and CLI.", f, 118, 36);
  const noteOp = clampTween(f, [108, 128], [0, 1]);
  const accent = APP_META.books.color;

  return (
    <OriginalFrame app="books" headline="Read EPUBs & highlight privately.">
      <div style={{ display: "flex", flex: 1, backgroundColor: C.paper, color: C.ink }}>
        {/* Left reader page */}
        <div
          style={{
            flex: 1.5,
            padding: "48px 64px",
            borderRight: `2px solid ${C.hair}`,
            display: "flex",
            flexDirection: "column",
            gap: 28,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", fontFamily: MONO, fontSize: 20, color: C.muted }}>
            <span>Agent Handbook · Ch. 1</span>
            <span>Page 1 of 12 · EPUB</span>
          </div>
          <div style={{ fontFamily: SANS, fontSize: 44, fontWeight: 700, letterSpacing: "-0.025em" }}>
            1. Private by default
          </div>
          <div style={{ fontFamily: SANS, fontSize: 30, lineHeight: 1.7, color: C.ink }}>
            Every book lives in your encrypted Drive, while reading progress and margin notes stay in their own encrypted
            records.{" "}
            <span
              style={{
                backgroundImage: "linear-gradient(#FFE066, #FFE066)",
                backgroundRepeat: "no-repeat",
                backgroundSize: `${Math.round(hl * 100)}% 100%`,
                padding: "2px 6px",
              }}
            >
              The server never sees what you read or highlight.
            </span>
          </div>
        </div>

        {/* Right notebook / annotations rail */}
        <div
          style={{
            flex: 1,
            backgroundColor: C.side,
            padding: "40px 36px",
            display: "flex",
            flexDirection: "column",
            gap: 20,
          }}
        >
          <div style={{ fontFamily: MONO, fontSize: 20, fontWeight: 700, color: C.muted }}>NOTEBOOK · 1 MARK</div>
          <div
            style={{
              backgroundColor: C.white,
              border: `2px solid ${C.ink}`,
              boxShadow: `6px 6px 0 ${accent}`,
              padding: "24px 26px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
              opacity: noteOp,
            }}
          >
            <div style={{ fontFamily: MONO, fontSize: 18, fontWeight: 700, color: C.muted }}>HIGHLIGHT · PAGE 1</div>
            <div style={{ fontSize: 24, borderLeft: "4px solid #FFE066", paddingLeft: 14, fontStyle: "italic" }}>
              "The server never sees what you read or highlight."
            </div>
            <div style={{ fontSize: 23, lineHeight: 1.45, color: C.ink }}>{noteText}</div>
          </div>
        </div>
      </div>
    </OriginalFrame>
  );
}
