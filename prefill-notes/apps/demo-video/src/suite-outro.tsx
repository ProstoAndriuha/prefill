import { AbsoluteFill, interpolate } from "remotion";
import { APP_ORDER, AppIconTile, HalftoneBackdrop, PrefillBrand, clampTween } from "./suite-ui";
import { C, MONO, SANS } from "./ui";

export function OriginalStyleOutro({ f }: { f: number }) {
  const enter = clampTween(f, [0, 22], [0, 1]);
  const cliIn = clampTween(f, [26, 48], [0, 1]);

  return (
    <AbsoluteFill>
      <HalftoneBackdrop color={C.paper} dotColor="rgba(11,11,11,0.08)" />
      <AbsoluteFill
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 38,
          opacity: enter,
          translate: `0px ${interpolate(enter, [0, 1], [16, 0])}px`,
        }}
      >
        <div style={{ display: "flex", gap: 22 }}>
          {APP_ORDER.map((id) => (
            <AppIconTile key={id} id={id} size={92} />
          ))}
        </div>

        <PrefillBrand size={128} />

        <div style={{ fontFamily: SANS, fontSize: 54, fontWeight: 500, letterSpacing: "-0.025em", color: C.ink }}>
          End-to-end encrypted. Browser &amp; CLI.
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 24, marginTop: 6, opacity: cliIn }}>
          <div
            style={{
              fontFamily: MONO,
              fontSize: 36,
              fontWeight: 600,
              backgroundColor: C.ink,
              color: C.paper,
              padding: "18px 42px",
            }}
          >
            prefill.here
          </div>
          <div
            style={{
              fontFamily: MONO,
              fontSize: 28,
              fontWeight: 600,
              backgroundColor: C.white,
              color: C.ink,
              border: `3px solid ${C.ink}`,
              boxShadow: `6px 6px 0 ${C.ink}`,
              padding: "18px 32px",
            }}
          >
            $ npx skills add sahil0x01/prefill
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
