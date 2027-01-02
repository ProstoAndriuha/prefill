import { AbsoluteFill, Easing, OffthreadVideo, interpolate, staticFile } from "remotion";
import { APP_ORDER, AppIconTile, HalftoneBackdrop, PrefillBrand, clampTween } from "./suite-ui";
import { C, MONO, SANS } from "./ui";

export function OriginalStyleIntro({ f }: { f: number }) {
  const enter = clampTween(f, [0, 20], [0, 1]);
  const iconsIn = clampTween(f, [18, 42], [0, 1]);
  const out = clampTween(f, [106, 120], [1, 0], Easing.in(Easing.cubic));

  return (
    <AbsoluteFill style={{ opacity: out }}>
      <HalftoneBackdrop color={C.paper} dotColor="rgba(11,11,11,0.08)" />

      {/* Left column matching original prefill-16x9.mp4 intro */}
      <div
        style={{
          position: "absolute",
          left: 112,
          top: 196,
          width: 720,
          display: "flex",
          flexDirection: "column",
          gap: 44,
          opacity: enter,
          translate: `0px ${interpolate(enter, [0, 1], [18, 0])}px`,
        }}
      >
        <PrefillBrand size={66} />
        <div
          style={{
            fontFamily: SANS,
            fontSize: 94,
            fontWeight: 800,
            letterSpacing: "-0.045em",
            lineHeight: 1.03,
            color: C.ink,
          }}
        >
          Seven apps.
          <br />
          One private
          <br />
          desk.
        </div>
        <div
          style={{
            fontFamily: MONO,
            fontSize: 26,
            fontWeight: 600,
            color: C.muted,
          }}
        >
          Browser + headless CLI for AI agents.
        </div>
        <div style={{ display: "flex", gap: 16, opacity: iconsIn, marginTop: 8 }}>
          {APP_ORDER.map((id) => (
            <AppIconTile key={id} id={id} size={74} />
          ))}
        </div>
      </div>

      {/* Right half of original prefill-16x9.mp4 intro (already has its own tilted frame & shadow) */}
      <div
        style={{
          position: "absolute",
          left: 830,
          top: 0,
          right: 0,
          bottom: 0,
          overflow: "hidden",
          opacity: enter,
        }}
      >
        <OffthreadVideo
          src={staticFile("prefill-original.mp4")}
          startFrom={0}
          endAt={89}
          style={{
            width: 1920,
            height: 1080,
            position: "absolute",
            left: -830,
            top: 0,
            objectFit: "cover",
          }}
        />
      </div>
    </AbsoluteFill>
  );
}
