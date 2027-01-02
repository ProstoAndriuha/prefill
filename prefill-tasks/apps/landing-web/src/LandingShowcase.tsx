import { useEffect, useRef, useState } from "react";
import { PRODUCT as P } from "./content";
import { Container, H2, Frame, GetStarted, SignIn } from "./LandingChrome";

export /* ── hero ────────────────────────────────────────────────────────── */

function DemoVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      v.pause();
      v.controls = true;
    } else {
      v.play().catch(() => (v.controls = true));
    }
  }, []);
  return (
    <video ref={ref} className="block aspect-[16/9] w-full bg-paper" poster="/demo/hero-poster.jpg" muted loop playsInline preload="metadata" aria-label={P.heroLabel}>
      <source src="/demo/hero.webm" type="video/webm" />
      <source src="/demo/hero.mp4" type="video/mp4" />
    </video>
  );
}

export function Hero() {
  return (
    <section className="relative overflow-hidden border-b border-hair">
      <div aria-hidden className="dot-grid absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent_60%)]" />
      <Container className="relative pt-16 pb-20 sm:pt-24 sm:pb-28">
        <div className="mx-auto flex max-w-[640px] flex-col items-center text-center">
          <h1 className="text-[44px] leading-[1.04] font-semibold tracking-[-0.035em] text-balance sm:text-[64px]">{P.headline}</h1>
          <p className="mt-5 max-w-[480px] text-[18px] leading-[1.6] text-pretty text-muted">{P.lead}</p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
            <GetStarted />
            <SignIn />
          </div>
          <p className="mt-4 max-w-[420px] text-[13px] text-muted">{P.underButtons}</p>
        </div>
        <div className="mx-auto mt-14 max-w-[1080px] sm:mt-20">
          <Frame>
            <DemoVideo />
          </Frame>
        </div>
      </Container>
    </section>
  );
}

export /* ── tour ────────────────────────────────────────────────────────── */

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function Tour() {
  const ref = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const chapters = P.tour.chapters;
  const current = chapters.reduce((at, c, i) => (now >= c.t - 0.05 ? i : at), 0);
  const jump = (t: number) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = t;
    void v.play().catch(() => {});
  };
  return (
    <section id="tour" className="border-b border-hair py-20 sm:py-28">
      <Container>
        <div className="reveal mb-10 max-w-[620px]">
          <H2>{P.tour.title}</H2>
          <p className="mt-4 text-[17px] leading-[1.6] text-pretty text-muted">{P.tour.text}</p>
        </div>
        <div className="reveal grid items-start gap-8 lg:grid-cols-[1fr_250px]">
          <Frame>
            <video
              ref={ref}
              className="block aspect-[16/9] w-full bg-paper"
              poster="/demo/walkthrough-poster.jpg"
              controls
              playsInline
              preload="none"
              onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
              aria-label={`A recorded tour of prefill ${P.name}`}
            >
              <source src="/demo/walkthrough.webm" type="video/webm" />
              <source src="/demo/walkthrough.mp4" type="video/mp4" />
            </video>
          </Frame>
          <ol aria-label="Chapters" className="grid grid-cols-2 gap-x-4 sm:grid-cols-3 lg:grid-cols-1">
            {chapters.map((c, i) => (
              <li key={c.t}>
                <button
                  type="button"
                  onClick={() => jump(c.t)}
                  aria-current={i === current ? "step" : undefined}
                  className={`flex w-full items-baseline gap-3 border-l-2 py-1.5 pl-3 text-left text-[14px] transition-colors ${
                    i === current ? "border-ink font-medium text-ink" : "border-hair text-muted hover:border-ink hover:text-ink"
                  }`}
                >
                  <span className="w-9 shrink-0 font-mono text-[12px] tabular-nums opacity-70">{clock(c.t)}</span>
                  <span>{c.title}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      </Container>
    </section>
  );
}

export /* ── screens ─────────────────────────────────────────────────────── */

function Screens() {
  return (
    <section className="border-b border-hair bg-side py-20 sm:py-28">
      <Container>
        <div className="reveal mb-12">
          <H2>{P.features.title}</H2>
        </div>
        <div className="grid gap-x-8 gap-y-12 md:grid-cols-2">
          {P.features.items.map((f) => (
            <figure key={f.title} className="reveal">
              <Frame bar={false}>
                <img src={f.shot} alt={f.alt} loading="lazy" width={1600} height={900} className="block h-auto w-full" />
              </Frame>
              <figcaption className="mt-4">
                <span className="block text-[15px] font-medium">{f.title}</span>
                <span className="mt-1 block text-[14px] leading-[1.55] text-muted">{f.text}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </Container>
    </section>
  );
}
