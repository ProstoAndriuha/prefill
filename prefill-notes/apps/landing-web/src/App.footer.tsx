import { Container, H2, GetStarted, SignIn, HOME_URL } from "./App.ui";
import { Logo, REPO_URL, GitHubIcon } from "./App.header";

export const FAQ: [string, string][] = [
  ["What is prefill Notes?", "prefill Notes is an open-source notes app for pages, drawings and PDFs. Everything is encrypted in your browser before it's saved, so the server can't read it."],
  ["Can you read my notes?", "No. Your prefill password makes the key in your browser, and it is never sent to us. That holds for every prefill app."],
  ["Do I need a separate account for each app?", "No. One prefill account works in Notes, Journal and every app that comes next."],
  ["If I already use Journal, can I use it for Notes?", "Yes. Sign in with the same prefill account. Your notebooks start empty and are encrypted with your key."],
  ["What if I forget my password?", "Use the recovery key you get at signup. Lose both and the notes can't be decrypted."],
  ["What does it cost?", "Hosted prefill is free for up to 100 MB, with every feature included. The paid prefill plan gives 100 GB for $5 a month or $50 a year. One plan covers every prefill app, and you manage it from the account page in any of them. Self-hosting is free with no limit."],
  ["Can I share a notebook?", "Not in the first version."],
  ["Is it open?", "Yes. Make a free account and start writing; there is no waitlist."],
];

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

/* ── join + footer ───────────────────────────────────────────────── */

export function Join() {
  return (
    <section id="join" className="bg-ink py-20 text-paper sm:py-28">
      <Container className="flex flex-col items-center text-center">
        <H2>Start writing in private</H2>
        <p className="mt-3 text-[16px] text-paper/60">A free prefill account takes a minute. Your password never leaves your browser.</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
          <GetStarted tone="dark" />
          <SignIn tone="dark" />
        </div>
      </Container>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="py-10">
      <Container className="flex flex-col gap-3 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between">
        <Logo />
        <nav aria-label="prefill apps" className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span aria-current="page" className="text-ink">Notes</span>
          <a href="https://prefill.here/journal" className="transition-colors duration-100 hover:text-ink">Journal</a>
          <a href="https://prefill.here/tasks" className="transition-colors duration-100 hover:text-ink">Tasks</a>
          <a href={HOME_URL} className="transition-colors duration-100 hover:text-ink">All apps</a>
        </nav>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="flex items-center gap-2 transition-colors duration-100 hover:text-ink">
            <GitHubIcon size={15} />
            Source on GitHub
          </a>
          <p>No cookies. Visits are counted with our own analytics.</p>
        </div>
      </Container>
    </footer>
  );
}
