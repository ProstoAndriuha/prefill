import { MotionSetting } from "../../../../../prefill-web/src/shared/MotionSetting";
import { useState } from "react";
import type { Me } from "../api";
import { formatBytes } from "../format";
import { Icon } from "../icons";
import { ACCENTS, setAccent, setTheme, THEMES, useAccent, useTheme, type AccentMode, type ThemeId } from "../theme";

type SectionId = "account" | "appearance" | "data";

const SECTIONS: [string, [SectionId, string][]][] = [
  ["Account", [["account", "Account & security"]]],
  ["App", [
    ["appearance", "Appearance"],
    ["data", "Import & export"],
  ]],
];

/** Notes settings: one section at a time, shared account pages, theme and export. */
export function Settings({
  me,
  onBack,
  onAccount,
  onExportAll,
  onDownloadFiles,
  onLogout,
}: {
  me: Me;
  onBack: () => void;
  onAccount: (section?: string) => void;
  onExportAll: () => void;
  onDownloadFiles: () => Promise<void>;
  onLogout: () => void;
}) {
  const [active, setActive] = useState<SectionId>("account");
  const [downloading, setDownloading] = useState(false);
  const [note, setNote] = useState("");
  const theme = useTheme();
  const accent = useAccent();
  const { plan } = me;
  const show = (id: SectionId) => active === id;

  async function download() {
    if (downloading) return;
    setDownloading(true);
    setNote("");
    try {
      await onDownloadFiles();
      setNote("Download ready.");
    } catch {
      setNote("Couldn't download the files. Try again.");
    }
    setDownloading(false);
  }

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

  const row = "flex flex-col gap-2 border-b border-hair px-[18px] py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6";
  const hint = "mt-0.5 block font-mono text-[12px] text-muted";
  const btn = "nbtn h-9 self-start sm:self-auto";

  return (
    <div className="enter-fade flex h-dvh bg-paper text-ink max-md:flex-col">
      <header className="safe-top flex h-12 flex-none items-center gap-2 border-b border-hair px-2 md:hidden">
        <button type="button" onClick={onBack} className="flex h-11 items-center gap-1.5 px-2 text-[15px]">
          <Icon name="chevron-left" />
          <span>Back</span>
        </button>
        <h1 className="text-[17px] font-semibold">Settings</h1>
      </header>
      <aside className="hidden w-[264px] flex-none flex-col overflow-y-auto border-r border-hair bg-[color-mix(in_srgb,var(--color-ink)_3%,var(--color-paper))] px-2 pb-6 md:flex">
        <div className="-mx-2 flex h-10 items-center border-b border-hair px-3.5">
          <button type="button" onClick={onBack} className="flex items-center gap-2 text-[13px]">
            <Icon name="chevron-left" /> Back to notes
          </button>
          <span className="kbd ml-auto">Esc</span>
        </div>
        <nav aria-label="Settings" className="flex flex-col">
          {nav}
        </nav>
      </aside>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[760px] flex-col gap-6 px-4 pb-16 pt-5 md:px-10 md:pt-10">
          <h1 className="hidden text-[26px] font-semibold tracking-tight md:block">Settings</h1>
          <select
            aria-label="Settings section"
            value={active}
            onChange={(e) => setActive(e.target.value as SectionId)}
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
            <section aria-labelledby="account-h" className="border border-ink bg-card">
              <h2 id="account-h" className="border-b border-hair px-[18px] py-3.5 text-[15px] font-semibold">
                Account &amp; security
              </h2>
              <div className={row}>
                <div>
                  <b className="block text-[14px] font-medium">{me.user.email}</b>
                  <span className={hint}>
                    {plan.name} · {formatBytes(plan.storage_used_bytes)} of {formatBytes(plan.storage_limit_bytes)} used across every prefill app
                  </span>
                </div>
                <button type="button" className={btn} onClick={() => onAccount()}>
                  Account &amp; security
                </button>
              </div>
              <div className={row}>
                <div>
                  <b className="block text-[14px] font-medium">Plan and storage</b>
                  <span className={hint}>One plan and one storage pool cover every prefill app.</span>
                </div>
                <button type="button" className={btn} onClick={() => onAccount("plan")}>
                  Plan &amp; storage
                </button>
              </div>
              <div className={row}>
                <div>
                  <b className="block text-[14px] font-medium">Signed-in devices</b>
                  <span className={hint}>Where you're logged in, and sign out other devices.</span>
                </div>
                <button type="button" className={btn} onClick={() => onAccount("devices")}>
                  Manage devices
                </button>
              </div>
              <div className={row}>
                <div>
                  <b className="block text-[14px] font-medium">Recovery key</b>
                  <span className={hint}>The only way back in if you forget your password.</span>
                </div>
                <button type="button" className={btn} onClick={() => onAccount("recovery")}>
                  {me.user.recovery_key_set ? "Recovery key" : "Make a recovery key"}
                </button>
              </div>
              <div className={row}>
                <div>
                  <b className="block text-[14px] font-medium">Sign out on this device</b>
                  <span className={hint}>Clears the unlocked keys from this browser.</span>
                </div>
                <button type="button" className={btn} onClick={onLogout}>
                  Sign out
                </button>
              </div>
            </section>
          )}

          {show("appearance") && (
            <section aria-labelledby="appearance-h" className="border border-ink bg-card">
              <h2 id="appearance-h" className="border-b border-hair px-[18px] py-3.5 text-[15px] font-semibold">
                Appearance
              </h2>
              <MotionSetting />
              <div className={row}>
                <div>
                  <b className="block text-[14px] font-medium">Theme</b>
                  <span className={hint}>On this device. Auto follows the system's light or dark setting.</span>
                </div>
                <div role="group" aria-label="Theme" className="grid grid-cols-[repeat(auto-fit,minmax(84px,1fr))] gap-1.5">
                  {THEMES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={theme === t.id}
                      onClick={() => setTheme(t.id as ThemeId)}
                      className={`h-9 border border-ink px-3 font-mono text-[12px] ${theme === t.id ? "bg-ink text-paper" : "bg-card hover:bg-paper"}`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className={row}>
                <div>
                  <b className="block text-[14px] font-medium">Accent colour</b>
                  <span className={hint}>A restrained colour for active states, selections and progress. Monochrome keeps plain ink everywhere.</span>
                </div>
                <div role="group" aria-label="Accent colour" className="flex flex-wrap gap-1.5">
                  {ACCENTS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      aria-pressed={accent === a.id}
                      onClick={() => setAccent(a.id as AccentMode)}
                      className={`flex h-9 items-center gap-2 border border-ink px-3 font-mono text-[12px] ${accent === a.id ? "bg-ink text-paper" : "bg-card hover:bg-paper"}`}
                    >
                      {a.id === "product" && <span aria-hidden className="inline-block size-3 border border-current" style={{ background: "var(--brand)" }} />}
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          {show("data") && (
            <section aria-labelledby="data-h" className="border border-ink bg-card">
              <h2 id="data-h" className="border-b border-hair px-[18px] py-3.5 text-[15px] font-semibold">
                Import &amp; export
              </h2>
              <div className={row}>
                <div>
                  <b className="block text-[14px] font-medium">Export everything</b>
                  <span className={hint}>One Markdown file with every page, in folder order. Decrypted on this device.</span>
                </div>
                <button type="button" className={btn} onClick={onExportAll}>
                  Export as markdown
                </button>
              </div>
              <div className={row}>
                <div>
                  <b className="block text-[14px] font-medium">Download all files</b>
                  <span className={hint}>Every attached file and image, decrypted on this device.</span>
                  {note && (
                    <span role="status" className={hint}>
                      {note}
                    </span>
                  )}
                </div>
                <button type="button" className={btn} disabled={downloading} onClick={() => void download()}>
                  {downloading ? "Preparing…" : "Download all files"}
                </button>
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
