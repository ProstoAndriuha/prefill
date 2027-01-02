import { MotionSetting } from "../../../../../prefill-web/src/shared/MotionSetting";
import { useEffect, useState } from "react";
import type { Me } from "../api";
import { PEN_LABEL } from "../journal/look";
import type { Journals } from "../journal/store";
import { LOCK_MINUTES, PAGE_COUNTS, PENS, TEXT_SIZES, type Settings as Prefs } from "../journal/types";
import { ACCENTS, setAccent, setTheme, THEMES, useAccent, useTheme, type AccentMode } from "../theme";
import { Icon } from "../icons";
import { ToolButton } from "../ui";
import { Section, Row, Pick, Switch } from "./JournalSettingsControls";
import { ExportAll, ImportFiles } from "./JournalSettingsTransfer";
export { ExportAll } from "./JournalSettingsTransfer";

const SECTIONS: [string, [string, string][]][] = [
  ["Account", [["account", "Account and keys"]]],
  ["Journal", [["journals", "Journals"], ["pens", "Pens and paper"], ["look", "Look and motion"], ["lock", "Lock"]]],
  ["More", [["plan", "Plan and storage"], ["transfer", "Import and export"]]],
];

/**
 * Journal's own settings, the same on every device, and the way to the shared prefill account
 * (keys, devices, plan) that every prefill app uses too. One section at a time.
 */
export function Settings({ me, store, onBack, onAccount }: { me: Me; store: Journals; onBack: () => void; onAccount: (section?: string) => void }) {
  const s = store.settings;
  const set = (patch: Partial<Prefs>) => store.saveSettings(patch);
  const theme = useTheme();
  const accent = useAccent();
  const [active, setActive] = useState("journals");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onBack();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onBack]);

  const show = (id: string) => active === id;
  const nav = SECTIONS.map(([group, items]) => (
    <div key={group} className="contents">
      <div className="px-3 pb-1 pt-4 font-mono text-[11.5px] text-muted">{group}</div>
      {items.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-current={active === id ? "true" : undefined}
          onClick={() => setActive(id)}
          className="flex h-8 flex-none items-center whitespace-nowrap px-3 text-left text-[13.5px] hover:bg-[color-mix(in_srgb,var(--color-ink)_6%,transparent)] aria-[current]:bg-[color-mix(in_srgb,var(--color-ink)_10%,transparent)] aria-[current]:font-medium"
        >
          {label}
        </button>
      ))}
    </div>
  ));

  return (
    <div className="enter-fade flex min-h-0 flex-1 flex-col md:flex-row">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-hair px-2 md:hidden">
        <button type="button" onClick={onBack} className="flex h-11 items-center gap-1.5 px-2 text-[15px]">
          <Icon name="chevron-left" />
          <span>Back</span>
        </button>
        <h1 className="text-[17px] font-semibold">Settings</h1>
      </header>
      <aside className="hidden w-[230px] flex-none flex-col overflow-y-auto border-r border-hair bg-[color-mix(in_srgb,var(--color-ink)_3%,var(--color-paper))] px-2 pb-6 md:flex">
        <div className="-mx-2 mb-1 flex h-10 items-center border-b border-hair px-3.5">
          <button type="button" onClick={onBack} className="flex items-center gap-2 text-[13px]">
            <Icon name="chevron-left" /> Back to journals
          </button>
        </div>
        <nav aria-label="Settings" className="flex flex-col">
          {nav}
        </nav>
      </aside>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="@container mx-auto flex w-full max-w-[700px] flex-col gap-8 px-5 pb-16 pt-5 md:px-8 md:pt-10">
          <h1 className="hidden text-[26px] font-semibold tracking-[-0.02em] md:block">Settings</h1>
          <select
            aria-label="Settings section"
            value={active}
            onChange={(e) => setActive(e.target.value)}
            className="h-10 w-full border border-ink bg-card px-2 font-mono text-[13px] text-ink md:hidden"
          >
            {SECTIONS.map(([group, items]) => (
              <optgroup key={group} label={group}>
                {items.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>

          {show("account") && (
            <Section id="account" title="Account and keys" note="Shared with every prefill app">
              <Row label={`Signed in as ${me.user.email}`} hint="One prefill account opens every prefill app. Your password never leaves this device.">
                <ToolButton onClick={() => onAccount()}>Account</ToolButton>
              </Row>
              <Row label="Recovery key" hint="The only way back in if you forget your password. We can't reset it for you.">
                <ToolButton onClick={() => onAccount("recovery")}>Recovery key</ToolButton>
              </Row>
              <Row label="Devices" hint="Where you're signed in.">
                <ToolButton onClick={() => onAccount("devices")}>Manage</ToolButton>
              </Row>
            </Section>
          )}

          {show("journals") && (
            <Section id="journals" title="Journals">
              <Row label="Open on" hint="What opening a journal shows.">
                <Pick value={s.openOn} options={[["today", "Today's page"], ["ribbon", "Ribbon page"]]} onPick={(openOn) => set({ openOn })} />
              </Row>
              <Row label="Pages in a new journal" hint="A full journal moves to the shelf and the next volume starts.">
                <Pick value={s.pages} options={PAGE_COUNTS.map((n) => [n, n ? String(n) : "Endless"] as const)} onPick={(pages) => set({ pages })} />
              </Row>
              <Row label="Daily prompt" hint="One gentle question at the top of an empty page. New journals start with this; each journal can change it.">
                <Switch label="Daily prompt" on={s.prompts} onChange={(prompts) => set({ prompts })} />
              </Row>
              <Row label="On this day" hint="Show past entries from the same date in the sidebar.">
                <Switch label="On this day" on={s.onThisDay} onChange={(onThisDay) => set({ onThisDay })} />
              </Row>
              <Row label="Week starts on">
                <Pick value={s.weekStart} options={[["monday", "Monday"], ["sunday", "Sunday"]]} onPick={(weekStart) => set({ weekStart })} />
              </Row>
            </Section>
          )}

          {show("pens") && (
            <Section id="pens" title="Pens and paper">
              <Row label="Default pen" hint="What a fresh page is written with.">
                <Pick value={s.pen} options={PENS.map((p) => [p, PEN_LABEL[p]] as const)} onPick={(pen) => set({ pen })} />
              </Row>
              <Row label="Text size">
                <Pick value={s.textSize} options={TEXT_SIZES.map((t) => [t, t[0].toUpperCase() + t.slice(1)] as const)} onPick={(textSize) => set({ textSize })} />
              </Row>
              <Row label="Photos in colour" hint="Off: prints are dithered black and white. New journals start with this; each journal can change it. The original is always kept.">
                <Switch label="Photos in colour" on={s.colour} onChange={(colour) => set({ colour })} />
              </Row>
            </Section>
          )}

          {show("look") && (
            <Section id="look" title="Look and motion">
              <MotionSetting />
              <Row label="Theme" hint="On this device only.">
                <Pick value={theme} options={THEMES.map((t) => [t.id, t.label] as const)} onPick={setTheme} />
              </Row>
              <Row label="Accent colour" hint="A restrained colour for active states, selections and progress. Monochrome keeps plain ink everywhere.">
                <Pick value={accent} options={ACCENTS.map((a) => [a.id, a.label] as const)} onPick={(a) => setAccent(a as AccentMode)} />
              </Row>
            </Section>
          )}

          {show("lock") && (
            <Section id="lock" title="Lock">
              <Row label="Lock journals after" hint="Locking closes every journal and clears the keys from memory. Your password opens them again.">
                <Pick value={s.lockAfter} options={LOCK_MINUTES.map((m) => [m, m === 0 ? "Never" : m === 60 ? "1 hour" : `${m} min`] as const)} onPick={(lockAfter) => set({ lockAfter })} />
              </Row>
              <Row label="Hide the page when the window loses focus" hint="Blurs the open page when you switch away, for shared screens.">
                <Switch label="Hide the page when the window loses focus" on={s.hideOnBlur} onChange={(hideOnBlur) => set({ hideOnBlur })} />
              </Row>
            </Section>
          )}

          {show("plan") && (
            <Section id="plan" title="Plan and storage" note="Shared with every prefill app">
              <Row label={me.plan.name} hint="One plan covers every prefill app, with one pool of storage.">
                <ToolButton onClick={() => onAccount("plan")}>See plans</ToolButton>
              </Row>
            </Section>
          )}

          {show("transfer") && (
            <Section id="transfer" title="Import and export">
              <ExportAll store={store} />
              <ImportFiles store={store} />
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
