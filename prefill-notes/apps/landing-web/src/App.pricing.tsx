import { useState } from "react";
import { Container, H2, SIGNUP_URL } from "./App.ui";
import { REPO_URL } from "./App.header";

type Tier = {
  name: string;
  storage: string;
  /** Whole dollars, or null while the price isn't set. */
  monthly: number | null;
  yearly: number | null;
  note: string;
};

// Keep in step with the `plans` table in prefill-accounts (apps/accounts-api/migrations), which
// bills every prefill app. Polar's two products charge these amounts.
export const TIERS: Tier[] = [
  { name: "Free", storage: "100 MB", monthly: 0, yearly: 0, note: "Plenty for text. Every feature included." },
  { name: "prefill", storage: "100 GB", monthly: 5, yearly: 50, note: "For images, PDFs, canvases and a whole archive of attachments." },
];

function Price({ tier, yearly }: { tier: Tier; yearly: boolean }) {
  if (tier.monthly === 0) {
    return (
      <p className="mt-5 flex items-baseline gap-1.5">
        <span className="text-[36px] leading-none font-semibold tracking-tight">$0</span>
        <span className="text-[14px] text-muted">forever</span>
      </p>
    );
  }
  if (tier.monthly === null || tier.yearly === null) {
    return (
      <p className="mt-5">
        <span className="block text-[20px] leading-[36px] font-semibold tracking-tight">Price coming soon</span>
        <span className="mt-1.5 block min-h-5 text-[13px] text-muted">monthly or yearly</span>
      </p>
    );
  }
  const perMonth = yearly ? tier.yearly / 12 : tier.monthly;
  return (
    <p className="mt-5">
      <span className="flex items-baseline gap-1.5">
        <span className="text-[36px] leading-none font-semibold tracking-tight">${Number.isInteger(perMonth) ? perMonth : perMonth.toFixed(2)}</span>
        <span className="text-[14px] text-muted">/ month</span>
      </span>
      <span className="mt-1.5 block min-h-5 text-[13px] text-muted">
        {yearly ? `$${tier.yearly} billed yearly, 2 months free` : "billed monthly"}
      </span>
    </p>
  );
}

export function Pricing() {
  const [yearly, setYearly] = useState(true);
  return (
    <section id="pricing" className="border-b border-hair py-20 sm:py-28">
      <Container>
        <div className="reveal flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <H2>One plan for every prefill app</H2>
            <p className="mt-3 max-w-[480px] text-[16px] leading-[1.6] text-muted">
              Every plan has every feature and covers Notes, Journal, Tasks, Drive, Docs and Sheets, with storage shared between them. You manage it in your prefill account.
            </p>
          </div>
          <div role="group" aria-label="Billing period" className="notch-sm flex self-start bg-hair p-[1px] sm:self-auto">
            {[
              { value: true, label: "Yearly" },
              { value: false, label: "Monthly" },
            ].map(({ value, label }) => (
              <button
                key={label}
                aria-pressed={yearly === value}
                onClick={() => setYearly(value)}
                className={`notch-sm px-4 py-1.5 text-[13px] transition-colors duration-100 ${
                  yearly === value ? "bg-ink text-paper" : "bg-paper text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {TIERS.map((tier) => (
            <div key={tier.name} className="reveal notch flex bg-ink p-[1px]">
              <div className="notch flex flex-1 flex-col bg-paper p-7">
                <p className="text-[15px] font-semibold">{tier.name}</p>
                <Price tier={tier} yearly={yearly} />
                <p className="mt-6 border-t border-hair pt-5 font-mono text-[13px]">{tier.storage} of storage</p>
                <p className="mt-2 text-[14px] leading-[1.55] text-muted">{tier.note}</p>
                <a href={SIGNUP_URL} className="mt-7 self-start text-[14px] font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
                  {tier.monthly === 0 ? "Get started free" : "Start free, upgrade later"}
                </a>
              </div>
            </div>
          ))}
        </div>
        <p className="reveal mt-6 text-[13px] leading-[1.6] text-muted">
          Prices in US dollars. If you go over your storage you can still read, export and
          delete everything; you just can't add more until you upgrade or free up space. If a
          paid plan ends with more stored than the free plan holds, attached files are deleted
          after 60 days and email warnings. Text is kept.
        </p>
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
          <p className="mt-3 max-w-[420px] text-[16px] leading-[1.6] text-muted">
            The same code runs on your own server, with no storage limit and no fee.
          </p>
        </div>
        <div className="reveal notch bg-ink p-[1px]">
          <div className="notch flex h-full flex-col bg-ink p-7 text-paper sm:p-9">
            <p className="text-[22px] font-semibold tracking-tight">Free and MIT licensed</p>
            <p className="mt-1 text-[15px] text-paper/60">
              <a href={REPO_URL} target="_blank" rel="noreferrer" className="underline decoration-paper/30 underline-offset-4 hover:decoration-paper">
                Code on GitHub
              </a>
            </p>
            <pre className="mt-8 border-t border-paper/15 pt-6 font-mono text-[14px]">
              <span className="text-paper/45">$ </span>docker compose up -d
              <span aria-hidden className="block-cursor ml-2" />
            </pre>
          </div>
        </div>
      </Container>
    </section>
  );
}
