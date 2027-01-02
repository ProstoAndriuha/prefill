import { useEffect, useRef, useState } from "react";
import { MotionSetting } from "../../../../../prefill-web/src/shared/MotionSetting";
import { Icon } from "../icons";
import { ACCENTS, setAccent, THEMES, setTheme, useAccent, useTheme, type AccentMode, type ThemeId } from "../theme";
import { formatBytes } from "../format";
import type { Me } from "../api";

const SETTINGS_SECTIONS: [string, [string, string][]][] = [
  ["Account", [["account", "Account & security"]]],
  ["App", [["appearance", "Appearance"]]],
];

export function SuiteSettings({ me, onBack, onOpenSecurity, onLogout }: { me: Me; onBack: () => void; onOpenSecurity: (section?: string) => void; onLogout: () => void }) {
  const theme = useTheme();
  const accent = useAccent();
  const [active, setActive] = useState("account");
  const { plan } = me;
  const row = "flex flex-col gap-2 border-b border-hair px-[18px] py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6";
  const hint = "mt-0.5 block font-mono text-[12px] text-muted";
  const btn = "nbtn h-9 self-start sm:self-auto";
  const nav = SETTINGS_SECTIONS.map(([group, items]) => (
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
    <div className="suite">
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <header className="flex h-12 flex-none items-center gap-2 border-b border-hair px-2 md:hidden">
          <button type="button" onClick={onBack} className="flex h-11 items-center gap-1.5 px-2 text-[15px]">
            <Icon name="chevron-left" />
            <span>Back</span>
          </button>
          <h1 className="text-[17px] font-semibold">Settings</h1>
        </header>
        <aside className="hidden w-[240px] flex-none flex-col overflow-y-auto border-r border-hair bg-side px-2 pb-6 md:flex">
          <div className="-mx-2 flex h-10 items-center border-b border-hair px-3.5">
            <button type="button" onClick={onBack} className="flex items-center gap-2 text-[13px]">
              <Icon name="chevron-left" /> Back to workspace
            </button>
            <span className="kbd ml-auto">Esc</span>
          </div>
          <nav aria-label="Settings" className="flex flex-col">
            {nav}
          </nav>
        </aside>
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-4 pb-16 pt-5 md:px-10 md:pt-10">
            <h1 className="hidden text-[26px] font-semibold tracking-tight md:block">Settings</h1>
            <select
              aria-label="Settings section"
              value={active}
              onChange={(e) => setActive(e.target.value)}
              className="h-10 w-full border border-ink bg-card px-2 font-mono text-[13px] text-ink md:hidden"
            >
              {SETTINGS_SECTIONS.map(([group, items]) => (
                <optgroup key={group} label={group}>
                  {items.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {active === "account" && (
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
                  <button type="button" className={btn} onClick={() => onOpenSecurity()}>
                    Account &amp; security
                  </button>
                </div>
                <div className={row}>
                  <div>
                    <b className="block text-[14px] font-medium">Plan and storage</b>
                    <span className={hint}>One plan and one storage pool cover every prefill app.</span>
                  </div>
                  <button type="button" className={btn} onClick={() => onOpenSecurity("plan")}>
                    Plan &amp; storage
                  </button>
                </div>
                <div className={row}>
                  <div>
                    <b className="block text-[14px] font-medium">Signed-in devices</b>
                    <span className={hint}>Where you're logged in, and sign out other devices.</span>
                  </div>
                  <button type="button" className={btn} onClick={() => onOpenSecurity("devices")}>
                    Manage devices
                  </button>
                </div>
                <div className={row}>
                  <div>
                    <b className="block text-[14px] font-medium">Recovery key</b>
                    <span className={hint}>The only way back in if you forget your password.</span>
                  </div>
                  <button type="button" className={btn} onClick={() => onOpenSecurity("recovery")}>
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
            {active === "appearance" && (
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
          </div>
        </main>
      </div>
    </div>
  );
}

/** Account menu in the header: settings and sign out live here instead of taking header space. */
export function AccountMenu({ me, onAccount, onSettings, onLogout }: { me: Me; onAccount: (section?: string) => void; onSettings: () => void; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc);
    };
  }, [open]);
  const initial = (me.user.email[0] ?? "?").toUpperCase();
  return (
    <div className="account-menu-wrap" ref={wrap}>
      <button type="button" className="account-btn" aria-haspopup="menu" aria-expanded={open} aria-label="Account menu" title={me.user.email} onClick={() => setOpen((v) => !v)}>
        <span aria-hidden className="account-avatar" data-initial={initial} />
        <span className="max-lg:hidden">Account</span>
      </button>
      {open && (
        <div role="menu" className="account-menu" aria-label="Account">
          <div className="account-menu-who">
            <b>{me.user.email}</b>
            <span>
              {me.plan.name} · {formatBytes(me.plan.storage_used_bytes)} of {formatBytes(me.plan.storage_limit_bytes)}
            </span>
          </div>
          <button type="button" role="menuitem" onClick={() => (setOpen(false), onAccount())}>
            Account &amp; security
          </button>
          <button type="button" role="menuitem" onClick={() => (setOpen(false), onSettings())}>
            Settings
          </button>
          <button type="button" role="menuitem" className="danger" onClick={() => (setOpen(false), onLogout())}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function ThemePicker() {
  const theme = useTheme();
  const label = THEMES.find((t) => t.id === theme)?.label;
  return (
    <label className="theme-picker" title={`Theme · ${label}`}>
      <Icon name="palette" />
      <span aria-hidden="true">{label}</span>
      <select aria-label="Theme" value={theme} onChange={(e) => setTheme(e.target.value as ThemeId)}>
        {THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
    </label>
  );
}
