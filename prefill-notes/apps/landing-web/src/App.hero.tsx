import { useEffect, useRef } from "react";
import { Container, GetStarted, SignIn, Frame } from "./App.ui";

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
    <video
      ref={ref}
      className="block aspect-[16/9] w-full bg-paper"
      poster="/demo/hero-poster.jpg"
      muted
      loop
      playsInline
      preload="metadata"
      aria-label="prefill Notes in use: writing a page, drawing a diagram and embedding it in the page, highlighting a PDF, searching, switching themes, and the same notes as the server sees them"
    >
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
          <h1 className="text-[44px] leading-[1.04] font-semibold tracking-[-0.035em] text-balance sm:text-[64px]">
            Notes the server can't read.
          </h1>
          <p className="mt-5 max-w-[480px] text-[18px] leading-[1.6] text-pretty text-muted">
            Encrypted in your browser before they're saved. Open source, and free to self-host.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
            <GetStarted />
            <SignIn />
          </div>
          <p className="mt-4 max-w-[420px] text-[13px] text-muted">Free up to 100 MB. Uses your prefill account, so Journal and Tasks open with it too.</p>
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
