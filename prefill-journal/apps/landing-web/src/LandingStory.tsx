import { PRODUCT as P } from "./content";
import { Container, H2, Frame, HOME_URL, GetStarted, SignIn, REPO_URL } from "./LandingChrome";

export /* ── you vs server ───────────────────────────────────────────────── */

function YouVsServer() {
  return (
    <section className="border-b border-hair py-20 sm:py-28">
      <Container className="grid items-center gap-12 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div className="reveal">
          <H2>What the server sees</H2>
          <ol className="mt-8 space-y-5">
            {P.steps.map((s, i) => (
              <li key={s} className="flex items-baseline gap-4 text-[17px] leading-[1.5]">
                <span className="font-mono text-[13px] text-muted">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        </div>
        <div className="reveal">
          <Frame bar={false}>
            <dl className="grid sm:grid-cols-2">
              <div className="p-6">
                <dt className="font-mono text-[12px] text-muted">You</dt>
                <dd className="mt-3 text-[15px] leading-[1.65]">{P.example}</dd>
              </div>
              <div className="border-t border-hair bg-side p-6 sm:border-t-0 sm:border-l">
                <dt className="font-mono text-[12px] text-muted">The server</dt>
                <dd className="mt-3 font-mono text-[13px] leading-[1.9] break-all text-muted">q7Vx2LmN0c9aRkT4ePz8uWbHs1YdGj6fQ3oIvC5tXnMaE7rKpD2wSyJ4hLzU8bN0gAfVqO</dd>
              </div>
            </dl>
          </Frame>
        </div>
      </Container>
    </section>
  );
}

export /* ── part of prefill ─────────────────────────────────────────────── */

const SUITE = [
  { name: "Notes", host: "prefill.here/notes" },
  { name: "Journal", host: "prefill.here/journal" },
  { name: "Tasks", host: "prefill.here/tasks" },
];

export function PartOfPrefill() {
  return (
    <section id="prefill" className="border-b border-hair py-20 sm:py-28">
      <Container className="grid gap-10 lg:grid-cols-[1fr_1.4fr] lg:gap-16">
        <div className="reveal">
          <H2>Part of prefill</H2>
          <p className="mt-3 max-w-[440px] text-[16px] leading-[1.6] text-muted">
            Your prefill account opens every prefill app. One password, one key, and the same lock on everything.
          </p>
          <a href={HOME_URL} className="mt-6 inline-block text-[14px] font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            See all prefill apps
          </a>
        </div>
        <ul className="reveal grid gap-4 sm:grid-cols-3">
          {SUITE.map((app) => {
            const here = app.name === P.name;
            return (
              <li key={app.name} className={`notch flex p-[1px] ${here ? "bg-ink" : "bg-hair"}`}>
                <a href={here ? undefined : `https://${app.host}`} aria-current={here ? "page" : undefined} className={`notch flex w-full flex-col gap-1 p-5 ${here ? "bg-paper" : "bg-side hover:bg-paper"}`}>
                  <span className="text-[20px] font-semibold tracking-[-0.02em]">{app.name}</span>
                  <span className="font-mono text-[12px] text-muted">{app.host}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}

export function Hosting() {
  return (
    <section id="hosting" className="border-b border-hair py-20 sm:py-28">
      <Container className="grid items-center gap-8 md:grid-cols-[1fr_1.2fr]">
        <div className="reveal">
          <H2>Or host it yourself</H2>
          <p className="mt-3 max-w-[420px] text-[16px] leading-[1.6] text-muted">The same code runs on your own server, next to the prefill account service.</p>
        </div>
        <div className="reveal notch bg-ink p-[1px]">
          <div className="notch flex h-full flex-col bg-ink p-7 text-paper sm:p-9">
            <p className="text-[22px] font-semibold tracking-tight">Free and MIT licensed</p>
            <p className="mt-1 text-[15px] text-paper/60">
              <a href={REPO_URL} target="_blank" rel="noreferrer" className="underline decoration-paper/30 underline-offset-4 hover:decoration-paper">
                Code on GitHub
              </a>
            </p>
          </div>
        </div>
      </Container>
    </section>
  );
}

export /* ── faq ─────────────────────────────────────────────────────────── */

const FAQ = P.faq;

export function Faq() {
  return (
    <section id="faq" className="border-b border-hair py-20 sm:py-28">
      <Container className="grid gap-8 md:grid-cols-[1fr_1.6fr]">
        <div className="reveal">
          <H2>Questions</H2>
        </div>
        <div className="reveal border-t border-ink">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group border-b border-hair">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-4 text-[16px] font-medium [&::-webkit-details-marker]:hidden">
                {q}
                <span aria-hidden className="font-mono text-[16px] text-muted group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="pb-5 text-[15px] leading-[1.65] text-muted">{a}</p>
            </details>
          ))}
        </div>
      </Container>
    </section>
  );
}

export /* ── join + footer ───────────────────────────────────────────────── */

function Join() {
  return (
    <section id="join" className="bg-ink py-20 text-paper sm:py-28">
      <Container className="flex flex-col items-center text-center">
        <H2>{P.closing}</H2>
        <p className="mt-3 text-[16px] text-paper/60">A free prefill account takes a minute. Your password never leaves your browser.</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
          <GetStarted tone="dark" />
          <SignIn tone="dark" />
        </div>
      </Container>
    </section>
  );
}
