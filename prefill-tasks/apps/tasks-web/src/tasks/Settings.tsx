import { useEffect, useState, type ReactNode } from "react";
import { usePhone } from "../device";
import { Back } from "./pixels";
import { ShortcutGrid } from "./Shortcuts";
import type { Tasks } from "./store";
import { type Entry, type List } from "./types";
import { Reminders } from "./TaskReminderSettings";
import { General, Tags, Appearance } from "./TaskSettingsSections";
import { ImportExport } from "./TaskSettingsTransfer";
import { Section } from "./TaskSettingsControls";
export { seg, sel, link, HOURS, snoozeName, ago, type PrefProps, type ExportFile } from "./taskSettingsValues";

const NAV: [group: string, items: [id: string, label: string][]][] = [
  [
    "Account",
    [
      ["profile", "Profile"],
      ["security", "Security & keys"],
      ["plan", "Plan & billing"],
    ],
  ],
  [
    "App",
    [
      ["reminders", "Reminders & devices"],
      ["general", "General"],
      ["tags", "Tags"],
      ["appearance", "Appearance"],
      ["shortcuts", "Keyboard shortcuts"],
      ["data", "Import & export"],
    ],
  ],
];

export type SettingsProps = {
  store: Tasks;
  lists: Entry<List>[];
  /** The account part to render (profile, security, plan), or nothing when there is no account (preview). */
  account?: (section: string) => ReactNode;
  /** False on sample data: no server to send reminders from. */
  remote: boolean;
  /** Open at this part. */
  section?: string;
  onRetag: (from: string, to: string) => void;
  onClose: () => void;
};

/** Settings, one part at a time: a menu on the left, or a section picker on phones. Esc goes back. */
export function Settings({ store, lists, account, remote, section, onRetag, onClose }: SettingsProps) {
  const phone = usePhone();
  const [active, setActive] = useState(section || (account ? "profile" : "reminders"));
  const { prefs, setPrefs } = store;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) onClose();
      if ((e.ctrlKey || e.metaKey) && e.key === ",") (e.preventDefault(), onClose());
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const nav = NAV.map(([group, items]) => (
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

  const accountFallback = (
    <div className="border border-hair px-[18px] py-4 text-[14px] text-muted">
      Account settings need a signed-in account.
    </div>
  );
  let content: ReactNode;
  if (active === "profile" || active === "security" || active === "plan") content = account ? account(active) : accountFallback;
  else if (active === "reminders") content = <Reminders prefs={prefs} setPrefs={setPrefs} remote={remote} />;
  else if (active === "general") content = <General prefs={prefs} setPrefs={setPrefs} lists={lists} />;
  else if (active === "tags") content = <Tags store={store} onRetag={onRetag} />;
  else if (active === "appearance") content = <Appearance />;
  else if (active === "shortcuts")
    content = (
      <Section id="shortcuts" title="Keyboard shortcuts">
        <ShortcutGrid />
      </Section>
    );
  else content = <ImportExport store={store} lists={lists} />;

  return (
    <div className="enter-fade flex h-dvh bg-paper text-ink max-md:flex-col">
      {phone ? (
        <header className="safe-top flex-none border-b border-hair">
          <div className="flex h-12 items-center gap-2 px-2">
            <button type="button" onClick={onClose} aria-label="Back to tasks" className="grid size-11 place-items-center">
              <Back />
            </button>
            <h1 className="text-[17px] font-semibold">Settings</h1>
          </div>
          <div className="px-4 pb-3">
            <select
              aria-label="Settings section"
              value={active}
              onChange={(e) => setActive(e.target.value)}
              className="h-10 w-full border border-ink bg-card px-2 font-mono text-[13px] text-ink"
            >
              {NAV.map(([group, items]) => (
                <optgroup key={group} label={group}>
                  {items.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        </header>
      ) : (
        <aside className="flex w-[264px] flex-none flex-col overflow-y-auto border-r border-hair bg-[color-mix(in_srgb,var(--color-ink)_3%,var(--color-paper))] px-2 pb-6">
          <div className="-mx-2 flex h-10 items-center gap-2 border-b border-hair pl-3.5 pr-3.5">
            <button type="button" onClick={onClose} className="flex h-8 items-center gap-2 px-1 text-[13px]">
              <Back /> Back to tasks
            </button>
            <span className="kbd ml-auto">Esc</span>
          </div>
          <nav aria-label="Settings" className="flex flex-col">
            {nav}
          </nav>
        </aside>
      )}
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[760px] flex-col gap-7 px-10 pb-16 pt-10 max-md:px-4 max-md:pt-5 max-md:pb-[max(4rem,env(safe-area-inset-bottom))]">
          {!phone && <h1 className="text-[26px] font-semibold tracking-tight">Settings</h1>}
          {content}
        </div>
      </main>
    </div>
  );
}
