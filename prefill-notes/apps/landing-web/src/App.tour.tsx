import { useRef, useState } from "react";
import { Container, H2, Frame } from "./App.ui";

const CHAPTERS: { t: number; title: string }[] = [
  { t: 0, title: "The landing page" },
  { t: 14.1, title: "Sign up" },
  { t: 22.3, title: "Recovery key" },
  { t: 33.2, title: "Folders and tabs" },
  { t: 39.6, title: "Writing" },
  { t: 61.4, title: "Links and backlinks" },
  { t: 65.1, title: "Split panes" },
  { t: 74.1, title: "Drawings" },
  { t: 106.8, title: "Embedding a drawing" },
  { t: 114.9, title: "PDFs and highlights" },
  { t: 130.5, title: "Search" },
  { t: 139.4, title: "Themes" },
  { t: 154.0, title: "What the server stores" },
  { t: 161.1, title: "Locked on reload" },
  { t: 166.4, title: "Account and security" },
];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function Tour() {
  const ref = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const current = CHAPTERS.reduce((at, c, i) => (now >= c.t - 0.05 ? i : at), 0);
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
          <H2>A three-minute tour.</H2>
          <p className="mt-4 text-[17px] leading-[1.6] text-pretty text-muted">
            The real app, recorded as is: sign up, write, link, draw, read a PDF, search, and see what the server actually stores.
          </p>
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
              aria-label="A recorded tour of prefill Notes"
            >
              <source src="/demo/walkthrough.webm" type="video/webm" />
              <source src="/demo/walkthrough.mp4" type="video/mp4" />
            </video>
          </Frame>
          <ol aria-label="Chapters" className="grid grid-cols-2 gap-x-4 sm:grid-cols-3 lg:grid-cols-1">
            {CHAPTERS.map((c, i) => (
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

/* ── screens ─────────────────────────────────────────────────────── */

function Shot({ src, alt, caption }: { src: string; alt: string; caption: string }) {
  return (
    <figure className="reveal">
      <Frame bar={false}>
        <img src={src} alt={alt} loading="lazy" width={1600} height={900} className="block h-auto w-full" />
      </Frame>
      <figcaption className="mt-4 text-[15px] font-medium">{caption}</figcaption>
    </figure>
  );
}

export function Screens() {
  return (
    <section className="border-b border-hair bg-side py-20 sm:py-28">
      <Container>
        <div className="reveal mb-12">
          <H2>Text, drawings and search.</H2>
        </div>
        <div className="grid gap-x-8 gap-y-12 md:grid-cols-3">
          <Shot
            src="/demo/shot-embed.jpg"
            alt="A page called Launch plan with a to-do list and a live signup-flow drawing embedded under it"
            caption="Drawings embedded inside pages"
          />
          <Shot
            src="/demo/shot-drawing.jpg"
            alt="A drawing with three boxes joined by arrows and a yellow sticky note"
            caption="Drawings for diagrams and sketches"
          />
          <Shot
            src="/demo/shot-pdf.jpg"
            alt="A PDF open in the reader with two passages highlighted in yellow and blue"
            caption="PDFs you can read and highlight"
          />
        </div>
      </Container>
    </section>
  );
}
