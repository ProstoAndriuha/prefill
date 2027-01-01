import { EncryptDemo } from "./components/EncryptDemo";
import { Container, H2, HOME_URL } from "./App.ui";

export function YouVsServer() {
  const steps = [
    "Your password makes the key, in your browser.",
    "Pages are encrypted before they're uploaded.",
    "The server only ever gets the encrypted copy.",
  ];
  return (
    <section className="border-b border-hair py-20 sm:py-28">
      <Container className="grid items-center gap-12 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div className="reveal">
          <H2>What the server sees</H2>
          <ol className="mt-8 space-y-5">
            {steps.map((s, i) => (
              <li key={s} className="flex items-baseline gap-4 text-[17px] leading-[1.5]">
                <span className="font-mono text-[13px] text-muted">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        </div>
        <div className="reveal">
          <EncryptDemo />
        </div>
      </Container>
    </section>
  );
}

/* ── hosting ─────────────────────────────────────────────────────── */

/* ── part of prefill ─────────────────────────────────────────────── */

const SUITE: { name: string; host: string; here?: boolean }[] = [
  { name: "Notes", host: "prefill.here/notes", here: true },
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
          <a
            href={HOME_URL}
            className="mt-6 inline-block text-[14px] font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink"
          >
            See all prefill apps
          </a>
        </div>
        <ul className="reveal grid gap-4 sm:grid-cols-3">
          {SUITE.map((app) => (
            <li key={app.name} className={`notch flex p-[1px] ${app.here ? "bg-ink" : "bg-hair"}`}>
              <a
                href={app.here ? undefined : `https://${app.host}`}
                aria-current={app.here ? "page" : undefined}
                className={`notch flex w-full flex-col gap-1 p-5 ${app.here ? "bg-paper" : "bg-side hover:bg-paper"}`}
              >
                <span className="text-[20px] font-semibold tracking-[-0.02em]">{app.name}</span>
                <span className="font-mono text-[12px] text-muted">{app.host}</span>
              </a>
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
