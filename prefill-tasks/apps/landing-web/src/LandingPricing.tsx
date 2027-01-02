import { useState } from "react";
import { Container, H2, SIGNUP_URL } from "./LandingChrome";

export /* ── pricing ─────────────────────────────────────────────────────── */

type Tier = {
  name: string;
  storage: string;
  /** Whole dollars, or null while the price isn't set. */
  monthly: number | null;
  yearly: number | null;
  note: string;
};

export // Keep in step with the `plans` table in prefill-accounts (apps/accounts-api/migrations), which
// bills every prefill app. Polar's two products charge these amounts.
const TIERS: Tier[] = [
  { name: "Free", storage: "100 MB", monthly: 0, yearly: 0, note: "Plenty for text. Every feature included." },
  { name: "prefill", storage: "100 GB", monthly: 5, yearly: 50, note: "For photos, video, files and years of attachments." },
];

export function Price({ tier, yearly }: { tier: Tier; yearly: boolean }) {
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
