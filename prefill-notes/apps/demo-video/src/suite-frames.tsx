import type { CSSProperties, ReactNode } from "react";
import type { AppId } from "./suite-brand";
import { AbsoluteFill, interpolate } from "remotion";
import { typed } from "./fx";
import { C, MONO, SANS } from "./ui";
import { AppIconTile, PrefillBrand, HalftoneBackdrop, clampTween, APP_META, SUITE_FPS } from "./suite-brand";

export function OriginalFrame({
  app,
  headline,
  badge,
  children,
  stageStyle,
}: {
  app: AppId;
  headline: string;
  badge?: string;
  children: ReactNode;
  stageStyle?: CSSProperties;
}) {
  const meta = APP_META[app];
  return (
    <AbsoluteFill>
      <HalftoneBackdrop color={meta.bg} />
      <AbsoluteFill
        style={{
          padding: "56px 138px 86px",
          display: "flex",
          flexDirection: "column",
          gap: 44,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
            <AppIconTile id={app} size={78} />
            <div style={{ display: "flex", alignItems: "baseline", gap: 26 }}>
              <span
                style={{
                  fontFamily: SANS,
                  fontSize: 54,
                  fontWeight: 800,
                  letterSpacing: "-0.035em",
                  color: C.ink,
                }}
              >
                {meta.name}
              </span>
              <span
                style={{
                  fontFamily: SANS,
                  fontSize: 50,
                  fontWeight: 400,
                  letterSpacing: "-0.025em",
                  color: C.ink,
                }}
              >
                {headline}
              </span>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            {badge && (
              <span
                style={{
                  fontFamily: MONO,
                  fontSize: 22,
                  fontWeight: 700,
                  padding: "8px 16px",
                  backgroundColor: C.ink,
                  color: C.paper,
                }}
              >
                {badge}
              </span>
            )}
            <PrefillBrand size={48} />
          </div>
        </div>

        <div
          style={{
            flex: 1,
            backgroundColor: C.paper,
            border: `3.5px solid ${C.ink}`,
            boxShadow: `16px 16px 0 ${C.ink}`,
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            ...stageStyle,
          }}
        >
          {children}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

/** Terminal window styled to sit inside OriginalFrame with the exact same brutalist/monochrome DNA. */
export function OriginalCliStage({
  frame,
  command,
  jsonLines,
  caption,
}: {
  frame: number;
  command: string;
  jsonLines: string[];
  caption: string;
}) {
  const cmdStart = 10;
  const shownCmd = typed(command, frame, cmdStart, 48);
  const doneTypingFrame = cmdStart + Math.ceil((command.length / 48) * SUITE_FPS);
  const showCursor = frame < doneTypingFrame + 10 && Math.floor(frame / 9) % 2 === 0;
  const outputStart = doneTypingFrame + 8;

  return (
    <div
      style={{
        flex: 1,
        backgroundColor: "#141413",
        color: C.paper,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div
        style={{
          height: 54,
          backgroundColor: "#1E1D1B",
          borderBottom: "2px solid #2D2B27",
          padding: "0 28px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontFamily: MONO,
          fontSize: 21,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14, color: "#A9A59C" }}>
          <span style={{ color: C.paper, fontWeight: 700 }}>prefill-cli</span>
          <span>·</span>
          <span>headless agent session</span>
        </div>
        <span style={{ color: "#86EFAC" }}>{caption}</span>
      </div>

      <div
        style={{
          flex: 1,
          padding: "40px 48px",
          fontFamily: MONO,
          display: "flex",
          flexDirection: "column",
          gap: 28,
        }}
      >
        <div style={{ fontSize: 31, lineHeight: 1.45, color: "#FFFFFF", wordBreak: "break-word" }}>
          <span style={{ color: "#86EFAC", marginRight: 16, fontWeight: 700 }}>$</span>
          <span>{shownCmd}</span>
          {showCursor && (
            <span
              style={{
                display: "inline-block",
                width: 16,
                height: 33,
                backgroundColor: "#86EFAC",
                verticalAlign: "text-bottom",
                marginLeft: 4,
              }}
            />
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {jsonLines.map((line, i) => {
            const start = outputStart + i * 3;
            const op = clampTween(frame, [start, start + 8], [0, 1]);
            const y = interpolate(op, [0, 1], [10, 0]);
            const isOk = line.includes('"ok": true');
            const isKey = /^\s*"[^"]+":/.test(line);
            return (
              <div
                key={i}
                style={{
                  fontSize: 27,
                  lineHeight: 1.42,
                  whiteSpace: "pre",
                  opacity: op,
                  translate: `0px ${y}px`,
                  color: isOk ? "#86EFAC" : isKey ? "#F3F1EB" : "#A9A59C",
                }}
              >
                {line}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
