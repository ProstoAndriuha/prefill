import { SuiteWordmark } from "../../../../../prefill-web/src/SuiteWordmark";
import { removeReading } from "./storage";
import { bookKey, format as bookFormat, type RecordRow } from "./books/model";
import { AppMenuButton } from "../AppRail";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppGlyph } from "../AppMenu";
import { AppRail } from "../AppRail";
import { Icon, type IconName } from "../icons";
import { ACCENTS, setAccent, THEMES, setTheme, useAccent, useTheme, type AccentMode, type ThemeId } from "../theme";
import { APP_ID } from "../base";
import { switchApp } from "../handoff";
import { handOffTo } from "../cross";
import { api, ApiError, errorMessage, type Me } from "../api";
import { vault } from "../crypto/client";
import { formatBytes } from "../format";
import { usePhone } from "../device";
import { modKey } from "../platform";
import { exportFolder } from "./export";
import { moveWouldCycle } from "./move";
import { confirmBulkTrash, planBulkTrash } from "./trash";
import { largeFileFilter } from "./large-files";
import { selectedFileBytes } from "./bulk-selection";
import { BulkSelectionSummary } from "./BulkSelectionSummary";
import { scanDuplicateFiles, startDuplicateScan } from "./duplicates";
import { Review } from "./Review";
import { Docs } from "./Docs";
import {
  prefix,
  resume,
  cancelUpload,
  type Link,
  checkUpdates,
  sources,
  catalog,
  write,
  bytes,
  upload,
  download,
  remove,
  isFile,
  AttachmentError,
  describeAttachmentError,
  type Item,
  type Data,
} from "./storage";
import { burstAt, burstOn } from "../celebrate";
import { local } from "./local";
import { Modal } from "./Modal";
import { ShareDialog } from "./ShareDialog";
import { HomeDashboard } from "./Home";
import { usePrivateMode } from "./privacy";
import { DOC_TEMPLATES, SHEET_TEMPLATES, type DocTemplate, type SheetTemplate } from "./templates";
import {
  FileGlyph,
  FilePreview,
  ImageThumb,
  MiniSheet,
  SheetThumb,
  appLabel,
  docText,
  docWords,
  excerpt,
  fmtBytes,
  fmtWhen,
  itemBytes,
  kindOf,
  linkLabel,
  useAttachmentImage,
} from "./bits";
import { FOLDER_COLORS, PIXEL_ICON_NAMES, PixelIcon } from "../screens/PageBits";
import { parseCSV } from "./grid";
import { documentAccept, spreadsheetAccept, validateWorkspaceFile, workspaceFileType } from "./import-formats";
import type { SheetsApi } from "./Sheets";
import "./suite.css";
import "./file-home.css";
import "./editors.css";

const Sheets = lazy(() => import("./Sheets"));
/** Icons used in the file browser, with a consistent stroke at toolbar sizes. */
function BrowserIcon({ name }: { name: "search" | "plus" | "list" | "grid" | "star" | "more" }) {
  const paths = {
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></>,
    plus: <path d="M12 4v16M4 12h16" />,
    list: <><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h1M3 12h1M3 18h1" /></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    star: <path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.5 6.3-.9z" />,
    more: <><circle cx="5" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="19" cy="12" r="1" fill="currentColor" /></>,
  };
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function BrowserNavIcon({ name }: { name: IconName }) {
  const paths: Partial<Record<IconName, ReactNode>> = {
    file: <><path d="M6 3h8l5 5v13H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M14 3v6h5" /></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
    archive: <><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v12h14V8M9 12h6" /></>,
    undo: <><path d="M4 11a8 8 0 1 1 3 7M4 5v6h6" /><path d="M12 7v5l3 2" /></>,
    pin: <><path d="m8 3 8 0-1 7 4 4H5l4-4zM12 14v7" /></>,
    trash: <><path d="M4 6h16M9 6V3h6v3M7 6l1 15h8l1-15M10 10v7M14 10v7" /></>,
    image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8" cy="9" r="1.5" /><path d="m4 17 5-5 3 3 3-4 5 6" /></>,
    disk: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 14h18M16 17h2" /></>,
    copy: <><rect x="8" y="7" width="13" height="14" rx="2" /><path d="M16 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
  };
  const path = paths[name];
  return path ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg> : <Icon name={name} />;
}

function BrowserFileIcon({ kind }: { kind: ReturnType<typeof kindOf> }) {
  if (kind === "folder") return <svg className="browser-file-icon" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><path fill="#e5a823" d="M3 7a3 3 0 0 1 3-3h7l3 4h10a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" /><path fill="#f9c65a" d="M3 12a2 2 0 0 1 2-2h22a2 2 0 0 1 2 2v14a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" /></svg>;
  const color = kind === "docs" ? "#4285e8" : kind === "sheets" || kind === "csv" ? "#21965b" : kind === "pdf" ? "#d64b45" : kind === "image" ? "#7c6ac8" : "#748394";
  return <svg className="browser-file-icon" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
    <path fill={color} d="M7 2h12l8 8v17a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3z" />
    <path fill="#fff" opacity=".42" d="M19 2v6a2 2 0 0 0 2 2h6z" />
    {kind === "sheets" || kind === "csv" ? <path d="M9 14h13v11H9zM9 19h13M15.5 14v11" fill="none" stroke="white" strokeWidth="1.5" /> :
      kind === "image" ? <path d="m8 24 5-6 4 4 3-3 4 5z" fill="white" /> :
      <path d="M9 15h13M9 19h13M9 23h9" fill="none" stroke="white" strokeWidth="1.7" strokeLinecap="round" />}
  </svg>;
}
const app = APP_ID === "notes" || APP_ID === "books" || APP_ID === "code" ? "drive" : APP_ID;
type Props = {
  me: Me;
  onOpenSecurity: (section?: string) => void;
  onLogout: () => void;
  onUsage: (bytes: number) => void;
};
const message = (e: unknown) =>
  e instanceof ApiError ? errorMessage(e) : e instanceof Error ? e.message : "Please try again.";
const labelFor = (v: string) => (v === "My files" ? (app === "docs" ? "Documents" : app === "sheets" ? "Spreadsheets" : "My files") : v);
const SMART_FOLDERS: [string, IconName][] = [
  ["Images", "image"],
  ["PDFs", "file"],
  ["Books", "file"],
  ["Large files", "disk"],
  ["Recently modified", "undo"],
  ["Duplicates", "copy"],
];

function ThemePicker() {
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

function PromptDialog({ title, initial, confirmLabel, onDone }: { title: string; initial: string; confirmLabel: string; onDone: (value: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <Modal close={() => onDone(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onDone(value.trim());
        }}
      >
        <h2>{title}</h2>
        <input
          ref={ref}
          aria-label={title}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onDone(null);
            }
          }}
        />
        <div className="dialog-actions">
          <button type="button" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button type="submit" className="solid" disabled={!value.trim()}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function ConfirmDialog({ message: text, confirmLabel, onDone }: { message: string; confirmLabel: string; onDone: (ok: boolean) => void }) {
  return (
    <Modal close={() => onDone(false)}>
      <h2>Are you sure?</h2>
      <p style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{text}</p>
      <div className="dialog-actions">
        <button type="button" onClick={() => onDone(false)}>
          Cancel
        </button>
        <button type="button" className="solid danger" onClick={() => onDone(true)}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

const SETTINGS_SECTIONS: [string, [string, string][]][] = [
  ["Account", [["account", "Account & security"]]],
  ["App", [["appearance", "Appearance"]]],
];

function SuiteSettings({ me, onBack, onOpenSecurity, onLogout }: { me: Me; onBack: () => void; onOpenSecurity: (section?: string) => void; onLogout: () => void }) {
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
          className="flex h-8 flex-none items-center whitespace-nowrap px-3 text-left text-[13.5px] hover:bg-[color-mix(in_srgb,var(--color-ink)_6%,transparent)] aria-[current]:bg-[color-mix(in_srgb,var(--color-ink)_10%,transparent)] aria-[current]:font-medium aria-[current]:shadow-[inset_3px_0_0_var(--color-ink)]"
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
function AccountMenu({ me, onAccount, onSettings, onLogout }: { me: Me; onAccount: (section?: string) => void; onSettings: () => void; onLogout: () => void }) {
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

/** Storage meter dialog: what uses the space, by app and by file type. */
function StorageBreakdown({ items, used, limit, onPlan, onClose }: { items: Item[]; used: number; limit: number; onPlan: () => void; onClose: () => void }) {
  const live = items.filter((i) => !i.data.driveTrash);
  const byApp = new Map<string, number>();
  const byKind = new Map<string, number>();
  let total = 0;
  for (const i of live) {
    const b = itemBytes(i);
    if (!b) continue;
    total += b;
    const a = i.data.type === "docs" ? "docs" : i.data.type === "sheets" ? "sheets" : i.source;
    byApp.set(a, (byApp.get(a) ?? 0) + b);
    const k = i.data.type === "docs" ? "Documents" : i.data.type === "sheets" ? "Spreadsheets" : kindOf(i) === "image" ? "Images" : kindOf(i) === "pdf" ? "PDFs" : kindOf(i) === "csv" || kindOf(i) === "markdown" ? "Tables & text" : "Other files";
    byKind.set(k, (byKind.get(k) ?? 0) + b);
  }
  const pct = (n: number) => (limit ? Math.min(100, (n / limit) * 100) : 0);
  const rows = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).filter(([, v]) => v > 0);
  return (
    <div className="storage-dialog">
      <h2 id="storage-title">Account storage</h2>
      <p className="storage-total">
        <b>{formatBytes(used)}</b> of {formatBytes(limit)} used across every prefill app
      </p>
      <div className="storage-meter" aria-hidden>
        {Array.from({ length: 30 }, (_, i) => (
          <i key={i} className={i < Math.max(used > 0 ? 1 : 0, Math.round((used / limit) * 30)) ? "on" : ""} />
        ))}
      </div>
      <div className="storage-cols">
        <section>
          <h3>By app</h3>
          {rows(byApp).map(([name, n]) => (
            <div key={name} className="storage-row">
              <span>{appLabel(name)}</span>
              <span className="storage-bar"><i style={{ width: `${Math.max(2, pct(n))}%` }} /></span>
              <b>{formatBytes(n)}</b>
            </div>
          ))}
          {!rows(byApp).length && <p className="preview-note">Nothing stored yet.</p>}
        </section>
        <section>
          <h3>By type</h3>
          {rows(byKind).map(([name, n]) => (
            <div key={name} className="storage-row">
              <span>{name}</span>
              <span className="storage-bar"><i style={{ width: `${Math.max(2, pct(n))}%` }} /></span>
              <b>{formatBytes(n)}</b>
            </div>
          ))}
          {!rows(byKind).length && <p className="preview-note">Nothing stored yet.</p>}
        </section>
      </div>
      <p className="preview-note">Sizes are approximate: documents and sheets are measured after decryption in this browser; small records are rounded to zero.</p>
      <div className="dialog-actions storage-actions">
        <button type="button" className="solid" onClick={() => (onClose(), onPlan())}>
          Plan &amp; storage settings
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

function DocsHome({ docs, onOpen, onCreate, onTemplate }: { docs: Item[]; onOpen: (item: Item) => void; onCreate: () => void; onTemplate: (t: DocTemplate) => void }) {
  const recent = [...docs].sort((a, b) => (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created)).slice(0, 3);
  return (
    <div className="app-home">
      <section aria-labelledby="docs-recent">
        <div className="home-row-head">
          <h2 id="docs-recent">Recent documents</h2>
        </div>
        {recent.length === 0 ? (
          <p className="home-empty">No documents yet. Start from a blank page or choose a template.</p>
        ) : (
          <div className="recent-cards">
            {recent.map((i) => {
              const text = docText(i.data);
              return (
                <button key={i.id} type="button" className="recent-card" onClick={() => onOpen(i)}>
                  <span className="recent-card-top">
                    <BrowserFileIcon kind="docs" />
                    <strong className="truncate">{i.data.name}</strong>
                  </span>
                  <span className="recent-doc-page" aria-hidden>
                    <b>{i.data.name}</b>
                    {excerpt(text, 150) || "An empty page, ready when you are."}
                  </span>
                  <span className="recent-card-meta">
                    <span>{docWords(i.data)} words</span>
                    <span>{fmtWhen(i.data.updated ?? i.data.created)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
      <section aria-labelledby="docs-templates">
        <div className="home-row-head">
          <h2 id="docs-templates">Start a new document</h2>
          <span className="template-label">Template gallery</span>
        </div>
        <div className="template-grid">
          <button type="button" className="template-card blank-template" onClick={onCreate}>
            <span className="template-blank" aria-hidden="true"><BrowserIcon name="plus" /></span>
            <strong>Blank document</strong>
          </button>
          {DOC_TEMPLATES.map((t) => (
            <button key={t.id} type="button" className="template-card" onClick={() => onTemplate(t)}>
              <TemplatePreview t={t} />
              <strong>{t.name}</strong>
              <span>{t.blurb}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/** A miniature page that mirrors the template's real layout: title, headings, tables, lists. */
function TemplatePreview({ t }: { t: DocTemplate }) {
  const widths = [100, 88, 72, 94, 64, 82, 58];
  return (
    <span className={`template-doc template-doc--${t.id}`} aria-hidden>
      {t.preview.map((b, i) => {
        if (b.k === "title") return <b key={i} className="td-title">{b.t}</b>;
        if (b.k === "meta") return <span key={i} className="td-meta">{Array.from({ length: b.n }, (_, j) => <i key={j} />)}</span>;
        if (b.k === "head") return <em key={i} className="td-head">{b.t}</em>;
        if (b.k === "para") return <span key={i} className="td-para">{Array.from({ length: b.n }, (_, j) => <i key={j} style={{ width: `${widths[(i + j) % widths.length]}%` }} />)}</span>;
        if (b.k === "list")
          return (
            <span key={i} className={`td-list${b.check ? " td-list--check" : ""}`}>
              {Array.from({ length: b.n }, (_, j) => (
                <span key={j}>
                  <u />
                  <i style={{ width: `${[78, 64, 86, 58][j % 4]}%` }} />
                </span>
              ))}
            </span>
          );
        if (b.k === "table")
          return (
            <span key={i} className="td-table" style={{ gridTemplateColumns: `repeat(${b.c}, minmax(0, 1fr))` }}>
              {Array.from({ length: b.c * b.r }, (_, j) => (
                <i key={j} data-head={j < b.c ? "true" : undefined} />
              ))}
            </span>
          );
        if (b.k === "sign") return <span key={i} className="td-sign" />;
        return <span key={i} className="td-gap" />;
      })}
    </span>
  );
}

function SheetsHome({ sheets, onOpen, onCreate, onTemplate }: { sheets: Item[]; onOpen: (item: Item) => void; onCreate: () => void; onTemplate: (t: SheetTemplate) => void }) {
  const recent = [...sheets].sort((a, b) => (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created)).slice(0, 3);
  const previews = useMemo(() => SHEET_TEMPLATES.map((t) => ({ t, rows: parseCSV(t.csv).slice(0, 5).map((r) => r.slice(0, 4)) })), []);
  return (
    <div className="app-home">
      <section aria-labelledby="sheets-recent">
        <div className="home-row-head">
          <h2 id="sheets-recent">Recent spreadsheets</h2>
        </div>
        {recent.length === 0 ? (
          <p className="home-empty">No spreadsheets yet. Start blank or choose a template.</p>
        ) : (
          <div className="recent-cards">
            {recent.map((i) => (
              <button key={i.id} type="button" className="recent-card" onClick={() => onOpen(i)}>
                <span className="recent-card-top">
                  <BrowserFileIcon kind="sheets" />
                  <strong className="truncate">{i.data.name}</strong>
                </span>
                <span className="recent-sheet-page">
                  <SheetThumb data={i.data} version={i.version} />
                </span>
                <span className="recent-card-meta">
                  <span>Spreadsheet</span>
                  <span>{fmtWhen(i.data.updated ?? i.data.created)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
      <section aria-labelledby="sheets-templates">
        <div className="home-row-head">
          <h2 id="sheets-templates">Start a new spreadsheet</h2>
          <span className="template-label">Template gallery</span>
        </div>
        <div className="template-grid">
          <button type="button" className="template-card blank-template" onClick={onCreate}>
            <span className="template-blank" aria-hidden="true"><BrowserIcon name="plus" /></span>
            <strong>Blank spreadsheet</strong>
          </button>
          {previews.map(({ t, rows }) => (
            <button key={t.id} type="button" className="template-card" onClick={() => onTemplate(t)}>
              <span className="template-sheet" aria-hidden>
                <MiniSheet rows={rows} maxCols={4} maxRows={4} />
              </span>
              <strong>{t.name}</strong>
              <span>{t.blurb}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function Suite(props: Props) {
  const { me, onUsage, onOpenSecurity, onLogout } = props;
  const phone = usePhone();
  const privateMode = usePrivateMode();
  const generation = useRef(0);
  const [refresh, reload] = useState(0);
  const cursors = useRef(new Map<(typeof sources)[number], number>());
  const [review, reviewing] = useState(false);
  const names = useRef(new Map<string, string>());
  const [items, list] = useState<Item[]>([]);
  const [refs, links] = useState(new Map<string, Link[]>());
  const [view, show] = useState(() => (new URLSearchParams(location.search).get("home") ? "Home" : "My files"));
  const [folder, enter] = useState("");
  const [search, find] = useState("");
  const [sort, order] = useState("Updated");
  const [sizeMB, setSizeMB] = useState("1");
  const largeEnough = largeFileFilter(sizeMB);
  const [typeFilter, setTypeFilter] = useState("all");
  const [layout, setLayoutState] = useState<"list" | "grid">(() => {
    try {
      return localStorage.getItem("prefill-layout-" + app) === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  const setLayout = (l: "list" | "grid") => {
    setLayoutState(l);
    try {
      localStorage.setItem("prefill-layout-" + app, l);
    } catch {
      /* private mode */
    }
  };
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkMove, setBulkMove] = useState(false);
  const [status, say] = useState("Opening…");
  const [error, fail] = useState("");
  const [readings, setReadings] = useState<RecordRow[]>([]);
  const [selected, pick] = useState("");
  const [moreMenu, setMoreMenu] = useState(false);
  const [move, moving] = useState(false);
  const [active, open] = useState("");
  const [picker, choose] = useState(false);
  const [source, filter] = useState("");
  const [menu, toggle] = useState(false);
  const [newMenu, setNewMenu] = useState(false);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const [fileMenu, setFileMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!fileMenu) return;
    fileMenuRef.current?.querySelector("button")?.focus();
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !fileMenuRef.current?.contains(e.target)) setFileMenu(null);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setFileMenu(null); };
    const close = () => setFileMenu(null);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
    };
  }, [fileMenu]);
  useEffect(() => {
    if (!newMenu) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Element && !e.target.closest("[data-new-menu]")) setNewMenu(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNewMenu(false);
        Array.from(document.querySelectorAll<HTMLButtonElement>("[data-new-menu] button[aria-expanded=true]")).find((b) => b.offsetWidth > 0)?.focus();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [newMenu]);
  const [settings, setSettings] = useState(false);
  const [sharing, setSharing] = useState("");
  const [storageOpen, setStorageOpen] = useState(false);
  const [titleOpen, setTitleOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [dupGroups, setDupGroups] = useState<Item[][] | null>(null);
  const [dupBusy, setDupBusy] = useState(false);
  const [dupFailed, setDupFailed] = useState(0);
  const [dupRetry, setDupRetry] = useState(0);
  const [uploads, setUploads] = useState<string[]>([]);
  const [transferring, busy] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const sheetsApi = useRef<SheetsApi | null>(null);
  const registerSheets = useCallback((api: SheetsApi | null) => {
    sheetsApi.current = api;
  }, []);
  const report = (text: string, fraction?: number) => {
    say(text);
    setUploadPct(fraction ?? null);
  };
  type DialogRequest =
    | { kind: "prompt"; title: string; initial: string; confirmLabel: string; resolve: (value: string | null) => void }
    | { kind: "confirm"; message: string; confirmLabel: string; resolve: (ok: boolean) => void };
  const [dialog, setDialog] = useState<DialogRequest | null>(null);
  const ask = (title: string, initial = "", confirmLabel = "Save") => new Promise<string | null>((resolve) => setDialog({ kind: "prompt", title, initial, confirmLabel, resolve }));
  const askConfirm = (message: string, confirmLabel = "Confirm") => new Promise<boolean>((resolve) => setDialog({ kind: "confirm", message, confirmLabel, resolve }));
  const finishDialog = (value: string | boolean | null) => {
    const current = dialog;
    setDialog(null);
    if (!current) return;
    if (current.kind === "prompt") current.resolve(typeof value === "string" ? value : null);
    else current.resolve(!!value);
  };
  useEffect(() => {
    if (status !== "Saved") return;
    const t = setTimeout(() => say(""), 2500);
    return () => clearTimeout(t);
  }, [status]);
  async function checkUploads() {
    setUploads((await local.keys(prefix(me.user.id))).map(String));
  }
  const input = useRef<HTMLInputElement>(null);
  const query = useRef<HTMLInputElement>(null);
  const selectionAnchor = useRef("");
  const docsInsert = useRef<((id: string) => void) | null>(null);
  const pending = useRef<Item | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef(0);
  const current = items.find((i) => i.id === active);
  const file = items.find((i) => i.id === selected);
  const latest = useRef(current);
  latest.current = current;
  const folderItem = items.find((i) => i.id === folder);
  const used = me.plan.storage_used_bytes;
  const limit = me.plan.storage_limit_bytes;
  const key = "prefill-draft-" + me.user.id + "-";

  function replace(item: Item) {
    generation.current++;
    list((old) => [item, ...old.filter((i) => i.id !== item.id)]);
  }
  function act(fn: () => Promise<unknown>) {
    fail("");
    void fn().catch((e) => {
      if (e instanceof AttachmentError) {
        const f = describeAttachmentError(e);
        fail(f.title + ". " + f.detail);
      } else fail(message(e));
      say("");
    });
  }
  async function usage() {
    const latest = await api.me();
    if (latest) onUsage(latest.plan.storage_used_bytes);
  }
  useEffect(() => {
    let alive = true;
    async function load() {
      const initial = generation.current;
      const results = await Promise.allSettled(sources.map(catalog));
      if (!alive || initial !== generation.current || pending.current) return;
      const all: Item[] = [];
      const map = new Map<string, Link[]>();
      results.forEach((r, i) => {
        if (r.status === "rejected") {
          fail("Could not load " + sources[i] + ". " + message(r.reason));
          return;
        }
        cursors.current.set(sources[i], r.value.since);
        if (sources[i] === "drive") setReadings(r.value.readings);
        all.push(...r.value.items);
        for (const [k, value] of r.value.names) names.current.set(k, value);
        for (const [id, ns] of r.value.refs) map.set(id, [...(map.get(id) ?? []), ...ns]);
      });
      list(all);
      links(map);
      say("");
      const target = all.find((i) => i.id === location.hash.slice(1));
      if (!refresh && target && !target.data.driveTrash) {
        if (target.data.type === app) act(() => edit(target));
        else pick(target.id);
      }
    }
    act(load);
    void checkUploads().catch(() => {});
    function keys(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!document.querySelector("dialog[open]")) setPalette((v) => !v);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        act(flush);
      }
    }
    function warn(e: BeforeUnloadEvent) {
      if (pending.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    const retry = () => act(flush);
    addEventListener("keydown", keys);
    addEventListener("beforeunload", warn);
    addEventListener("online", retry);
    return () => {
      alive = false;
      removeEventListener("keydown", keys);
      removeEventListener("beforeunload", warn);
      removeEventListener("online", retry);
      clearTimeout(timer.current);
    };
  }, [refresh]);
  useEffect(() => {
    if (active || selected || transferring) return;
    let alive = true;
    const check = async () => {
      if (document.hidden || pending.current) return;
      const changes = await Promise.all([...cursors.current].map(([source, since]) => checkUpdates(source, since).catch(() => false)));
      if (alive && changes.some(Boolean)) {
        reload((n) => n + 1);
        void usage().catch(() => {});
      }
    };
    const interval = setInterval(check, 20000);
    addEventListener("focus", check);
    return () => {
      alive = false;
      clearInterval(interval);
      removeEventListener("focus", check);
    };
  }, [active, selected, transferring]);
  async function edit(item: Item) {
    if (item.data.driveTrash) return;
    const raw = await local.get<string>(key + item.id).catch(() => undefined);
    open(item.id);
    show("My files");
    history.replaceState(null, "", "#" + item.id);
    if (raw) {
      const [draft] = await vault.openRecords([{ id: item.id, ciphertext: raw }]);
      const saved = draft as { data: Data; version: number } | null;
      if (saved && (await askConfirm("Recover the unsaved local draft?", "Recover"))) {
        if (saved.version !== item.version) {
          download("unsaved-draft.json", new Blob([JSON.stringify(saved.data)]));
          fail("Another device saved changes. Your draft was exported separately.");
          return;
        }
        change(item, saved.data);
      } else if (saved) await local.remove(key + item.id);
    }
  }
  function change(item: Item, data: Data) {
    const next = { ...item, data: { ...data, updated: Date.now() } };
    pending.current = next;
    replace(next);
    say("Saving…");
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => act(flush), 550);
  }
  async function flush(): Promise<void> {
    if (saving.current) {
      await saving.current;
      if (pending.current) return flush();
      return;
    }
    if (!pending.current) return;
    saving.current = (async () => {
      while (pending.current) {
        const item = pending.current;
        const cipher = await vault.sealRecord(item.id, { version: item.version, data: item.data });
        try {
          await local.put(key + item.id, cipher);
        } catch {
          /* Keep the tab open until the remote write succeeds. */
        }
        const result = await write(item);
        if (result.storage_used_bytes != null) onUsage(result.storage_used_bytes);
        else void usage();
        await local.remove(key + item.id).catch(() => {});
        if (pending.current === item) {
          pending.current = null;
          replace({ ...item, version: result.version });
        } else {
          pending.current = { ...pending.current, version: result.version };
          replace(pending.current);
        }
      }
      say("Saved");
      fail("");
    })();
    try {
      await saving.current;
    } finally {
      saving.current = null;
    }
  }
  async function save(item: Item) {
    const result = await write(item);
    if (result.storage_used_bytes != null) onUsage(result.storage_used_bytes);
    else void usage();
    const next = { ...item, version: result.version };
    replace(next);
    return next;
  }
  async function create(type: Data["type"], f?: File, template?: DocTemplate | SheetTemplate) {
    if (f && (type === "docs" || type === "sheets")) {
      validateWorkspaceFile(f, type);
      if (/\.(docx|odt|html|htm|ods|xlsx)$/i.test(f.name)) {
        const warning = /\.ods$/i.test(f.name)
          ? "ODS imports cell values and basic formulas. Styles, charts and other advanced features may differ. Export as XLSX for the best results."
          : /\.(docx|odt|html|htm)$/i.test(f.name)
            ? "This creates an editable copy of the text, basic formatting, lists and tables. Images, page layout, tracked changes and complex formatting may be omitted."
            : "This creates an editable copy. Some advanced formatting and embedded objects may differ.";
        if (!(await askConfirm(warning + " The original stays unchanged.", "Import copy"))) return;
      }
    }
    const name =
      template?.name ??
      f?.name.replace(/\.[^.]+$/, "") ??
      (type === "folder" ? (await ask("New folder", "", "Create"))?.trim() : type === "docs" ? "Untitled document" : type === "sheets" ? "Untitled spreadsheet" : "");
    if (!name) return;
    const data: Data = { type, name, created: Date.now(), parent: folder };
    if (type === "docs") {
      if (f && /\.(md|markdown)$/i.test(f.name)) data.body = await f.text();
      else if (f) data.document = await (await import("./document-import")).importDocument(f);
      else data.body = template ? (template as DocTemplate).body : "";
    }
    if (type === "sheets") {
      const wb = await import("./workbook");
      if (template) {
        const csvFile = new File([(template as SheetTemplate).csv], name + ".csv", { type: "text/csv" });
        data.ironcalc = await wb.importWorkbook(csvFile);
      } else data.ironcalc = await wb.importWorkbook(f);
    }
    const item = await save({ id: crypto.randomUUID(), source: "drive", version: 0, data });
    if (type === app) await edit(item);
    else if (type === "docs" || type === "sheets") {
      const key = await vault.handOver();
      if (key) window.name = "prefill-handoff:" + type + ":" + key;
      location.assign("/" + type + "/#" + item.id);
    } else home(folder);
  }
  function home(id = "", v = "My files") {
    show(v);
    enter(id);
    find("");
    filter("");
    toggle(false);
    pick("");
    moving(false);
    setChecked(new Set());
    setBulkMove(false);
    if (location.hash) history.replaceState(null, "", location.pathname);
  }
  function attach(id: string) {
    const target = pending.current ?? latest.current;
    if (!target || target.id !== current?.id) return;
    if (target.data.type === "docs" && docsInsert.current) {
      docsInsert.current(id);
      requestAnimationFrame(() => {
        const node = document.querySelector(`.doc-attach-node[data-attachment-id="${id}"]`);
        if (node) {
          const r = node.getBoundingClientRect();
          burstAt(r.left + 30, r.top + 30, { count: 24, distance: 64, size: 5 });
        }
      });
    } else {
      change(target, { ...target.data, links: [...new Set([...(target.data.links ?? []), id])] });
    }
    choose(false);
  }
  async function receive(files: File[]) {
    if (transferring) return;
    busy(true);
    try {
      for (const f of files) {
        say("Reading " + f.name);
        if (!current && app !== "drive") {
          validateWorkspaceFile(f, app);
          await create(app, f);
          say("");
          return;
        }
        const item = await upload(f, folder, me.user.id, report);
        replace(item);
        if (current) attach(item.id);
        await usage();
      }
      say("");
    } finally {
      busy(false);
      setUploadPct(null);
      await checkUploads();
    }
  }
  function usedIn(i: Item): Link[] {
    const out = (refs.get(i.id) ?? []).filter((x) => x.app !== "drive");
    for (const v of items)
      if (v.data.links?.includes(i.id) && (v.data.type === "docs" || v.data.type === "sheets")) out.push({ app: v.data.type, name: v.data.name, id: v.id });
    return [...new Map(out.map((link) => [link.app + link.id, link])).values()];
  }
  async function trash(i: Item, confirm = true) {
    if (i.data.type === "folder" && items.some((v) => v.data.parent === i.id && !v.data.driveTrash)) throw Error("Move the contents out of this folder first.");
    const ns = usedIn(i);
    if (confirm && !i.data.driveTrash && !(await askConfirm("Move " + i.data.name + " to Trash everywhere? " + (ns.length ? "Used in " + ns.map((l) => l.name).join(", ") : ""), "Move to Trash"))) return;
    await save({ ...i, data: { ...i.data, driveTrash: i.data.driveTrash ? undefined : Date.now() } });
    pick("");
  }
  function parents(id: string) {
    const chain: Item[] = [];
    while (id && !chain.some((i) => i.id === id)) {
      const i = items.find((v) => v.id === id);
      if (!i) break;
      chain.unshift(i);
      id = i.data.parent ?? "";
    }
    return chain;
  }
  const folders = items.filter((i) => i.data.type === "folder" && !i.data.driveTrash);
  const allDocs = items.filter((i) => i.data.type === "docs" && !i.data.driveTrash);
  const allSheets = items.filter((i) => i.data.type === "sheets" && !i.data.driveTrash);

  // Duplicates are checked locally by size then by an exact SHA-256 of the decrypted bytes.
  useEffect(() => {
    if (view !== "Duplicates") {
      setDupGroups(null);
      setDupFailed(0);
      setDupBusy(false);
      return;
    }
    setDupBusy(true);
    const files = items.filter((i) => isFile(i) && !i.data.driveTrash);
    return startDuplicateScan(
      () => scanDuplicateFiles(files, itemBytes, bytes),
      ({ groups, failed }) => {
        setDupGroups(groups);
        setDupFailed(failed);
        setDupBusy(false);
      },
    );
  }, [view, items, dupRetry]);
  const extraCopies = dupGroups?.reduce((total, group) => total + group.length - 1, 0) ?? 0;
  const dupIds = useMemo(() => new Set((dupGroups ?? []).flat().map((i) => i.id)), [dupGroups]);

  const matchesType = (i: Item) => {
    const kind = kindOf(i);
    switch (typeFilter) {
      case "images": return kind === "image";
      case "documents": return ["docs", "markdown"].includes(kind);
      case "spreadsheets": return ["sheets", "csv"].includes(kind);
      case "epub": case "pdf": case "audio": case "video": return kind === typeFilter;
      case "other": return !["image", "docs", "markdown", "sheets", "csv", "pdf", "epub", "audio", "video"].includes(kind);
      default: return true;
    }
  };
  const visible = items
    .filter((i) => {
      const d = i.data;
      if (app !== "drive" && d.type !== app) return false;
      if (!!d.driveTrash !== (view === "Trash")) return false;
      if (view === "Home") return false;
      const needle = search.trim().toLowerCase();
      if (!d.name.toLowerCase().includes(needle)) return false;
      if (view === "Large files" && !largeEnough?.(itemBytes(i))) return false;
      if (needle) return app !== "drive" || view === "Trash" || matchesType(i);
      if (view === "Attachments")
        return isFile(i) && (i.source !== "drive" || usedIn(i).length > 0) && (!source || i.source === source || usedIn(i).some((v) => v.app === source));
      if (view === "Starred") return d.star;
      if (view === "Images") return kindOf(i) === "image";
      if (view === "Books") return readings.some((r) => !r.data.hidden && r.data.file === bookKey(i));
      if (view === "PDFs") return kindOf(i) === "pdf";
      if (view === "Recently modified") return Date.now() - (d.updated ?? d.created) <= 7 * 86400000 && isFile(i);
      if (view === "Duplicates") return dupIds.has(i.id);
      if (view === "Recent") return true;
      if (app === "drive" && !matchesType(i)) return false;
      return app !== "drive" || search || view !== "My files" || (folders.some((f) => f.id === d.parent) ? d.parent : "") === folder;
    })
    .sort((a, b) =>
      view === "Duplicates"
        ? (dupGroups?.findIndex((g) => g.some((x) => x.id === a.id)) ?? 0) - (dupGroups?.findIndex((g) => g.some((x) => x.id === b.id)) ?? 0) || a.data.name.localeCompare(b.data.name)
        : sort === "Name"
          ? a.data.name.localeCompare(b.data.name)
          : sort === "Size"
            ? itemBytes(b) - itemBytes(a)
            : (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created),
    );
  const selectRow = (id: string, e: React.MouseEvent) => {
    if (e.shiftKey && selectionAnchor.current) {
      const a = visible.findIndex((i) => i.id === selectionAnchor.current);
      const b = visible.findIndex((i) => i.id === id);
      if (a >= 0 && b >= 0) {
        setChecked(new Set(visible.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => i.id)));
        return;
      }
    }
    selectionAnchor.current = id;
    if (e.metaKey || e.ctrlKey) checkOne(id);
    else setChecked(new Set([id]));
  };
  const account = (fn: () => void) =>
    act(async () => {
      await flush();
      fn();
    });
  const closeFile = () => {
    pick("");
    moving(false);
    setMoreMenu(false);
  };
  const trigger = () => input.current?.click();

  // ── bulk actions
  function changeSize(value: string) {
    if (sizeMB === value) return;
    setSizeMB(value);
    // Bulk actions must not include files hidden by a new size limit.
    setChecked(new Set());
    selectionAnchor.current = "";
  }
  const checkOne = (id: string) =>
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const checkedItems = items.filter((i) => checked.has(i.id) && !i.data.driveTrash);
  const checkedTrash = items.filter((i) => checked.has(i.id) && !!i.data.driveTrash);
  const checkedFiles = checkedItems.filter(isFile);
  const fileBytes = APP_ID === "drive" ? selectedFileBytes(checkedFiles.map((i) => i.data.size)) : null;
  const allStarred = checkedItems.length > 0 && checkedItems.every((i) => i.data.star);
  const moveNodes = items.map((i) => ({ id: i.id, parent: i.data.parent ?? "" }));
  const checkedIds = new Set(checkedItems.map((i) => i.id));
  const allVisibleChecked = visible.length > 0 && visible.every((i) => checked.has(i.id));
  const toggleAll = () => setChecked(allVisibleChecked ? new Set() : new Set(visible.map((i) => i.id)));
  async function bulkTrash() {
    if (!checkedItems.length) return;
    const { eligible, blocked } = planBulkTrash(items, checkedItems);
    const blockedNames = blocked.map((i) => `“${i.data.name}”`).join(", ");
    if (!eligible.length) {
      fail(`Nothing was moved. Move the contents out of ${blockedNames} first.`);
      return;
    }
    await confirmBulkTrash(eligible, blockedNames,
      (i) => ({ name: i.data.name, references: usedIn(i) }),
      (message) => askConfirm(message, "Move to Trash"),
      async (i) => {
        await save({ ...i, data: { ...i.data, driveTrash: Date.now() } });
        setChecked((selected) => {
          const remaining = new Set(selected);
          remaining.delete(i.id);
          return remaining;
        });
      });
  }
  async function bulkStar() {
    const star = !allStarred;
    for (const i of checkedItems) {
      if (i.data.star === star) continue;
      await save({ ...i, data: { ...i.data, star } });
    }
    setChecked(new Set());
  }
  async function bulkDownload() {
    for (const i of checkedFiles) await download(i.data.name, new Blob([(await bytes(i)) as BlobPart]));
  }
  async function bulkMoveTo(target: string) {
    if (moveWouldCycle(moveNodes, checkedIds, target)) {
      fail("That folder is inside the selection. Choose another place.");
      return;
    }
    for (const i of checkedItems) await save({ ...i, data: { ...i.data, parent: target } });
    setChecked(new Set());
    setBulkMove(false);
  }

  useEffect(() => {
    if (!moreMenu) return;
    const off = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest(".mast-menu-wrap, .phone-more-sheet")) setMoreMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMoreMenu(false);
    addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc);
    };
  }, [moreMenu]);

  if (settings) {
    return <SuiteSettings me={me} onBack={() => setSettings(false)} onOpenSecurity={(section) => account(() => (setSettings(false), onOpenSecurity(section)))} onLogout={() => account(onLogout)} />;
  }

  const paletteCommands: PaletteCommand[] = [
    { id: "note", label: "Create a note", hint: "Notes", run: () => void handOffTo("notes", "/notes/?new=page") },
    { id: "task", label: "Add a task", hint: "Tasks", run: () => void handOffTo("tasks", "/tasks/?new=1") },
    { id: "journal", label: "Write today's journal", hint: "Journal", run: () => void handOffTo("journal") },
    {
      id: "upload",
      label: app === "drive" ? "Upload a file" : `Import ${app === "docs" ? "Markdown" : "CSV or XLSX"}`,
      hint: current ? "Attach to this item" : "Files",
      run: () => trigger(),
    },
    { id: "new-doc", label: "New document", hint: "Docs", run: () => act(() => create("docs")) },
    { id: "new-sheet", label: "New spreadsheet", hint: "Sheets", run: () => act(() => create("sheets")) },
    { id: "new-folder", label: "New folder", hint: "Drive", run: () => act(() => create("folder")) },
    ...(app !== "drive" ? [{ id: "open-drive", label: "Open Drive", hint: "Files", run: () => void handOffTo("drive") }] : []),
    ...(app !== "docs" ? [{ id: "open-docs", label: "Open Docs", hint: "Documents", run: () => void handOffTo("docs") }] : []),
    ...(app !== "sheets" ? [{ id: "open-sheets", label: "Open Sheets", hint: "Spreadsheets", run: () => void handOffTo("sheets") }] : []),
    { id: "settings", label: "Settings", hint: "Appearance & account", run: () => setSettings(true) },
    { id: "account", label: "Account & security", hint: "Plan, devices, keys", run: () => onOpenSecurity() },
  ];
  const paletteOpenItem = (item: Item) => {
    if (item.data.type === "docs" || item.data.type === "sheets") {
      if (item.data.type === app) void edit(item);
      else void handOffTo(item.data.type, "/" + item.data.type + "/#" + item.id);
    } else if (item.data.type === "folder") home(item.id);
    else pick(item.id);
  };
  const primaryLabel = app === "drive" ? "New" : app === "docs" ? "New document" : "New spreadsheet";
  const showFileMenu = (id: string, x: number, y: number) => setFileMenu({
    id, x: Math.max(8, Math.min(x, window.innerWidth - 220)), y: Math.max(8, Math.min(y, window.innerHeight - 244)),
  });
  const menuFor = fileMenu && items.find((i) => i.id === fileMenu.id);
  const newMenuOptions = (
    <div className="browser-new-menu" aria-label="Create or import">
      {app === "drive" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); act(() => create("folder")); }}>New folder</button>}
      {app === "drive" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); trigger(); }}>File upload</button>}
      {app !== "sheets" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); act(() => create("docs")); }}>Blank document</button>}
      {app !== "docs" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); act(() => create("sheets")); }}>Blank spreadsheet</button>}
      {app !== "drive" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); trigger(); }}>
        Open from computer… <small>{app === "docs" ? "DOCX, ODT, HTML, MD, TXT" : "XLSX, ODS, CSV, TSV"}</small>
      </button>}
      {app !== "drive" && <p className="import-help">Google {app === "docs" ? "Docs" : "Sheets"}: use File → Download → {app === "docs" ? "Microsoft Word (.docx)" : "Microsoft Excel (.xlsx)"}.</p>}
    </div>
  );
  const openHomeItem = (item: Item) => {
    if (item.data.type === "docs" || item.data.type === "sheets") {
      if (item.data.type === app) void edit(item);
      else void handOffTo(item.data.type, "/" + item.data.type + "/#" + item.id);
    } else if (item.data.type === "folder") home(item.id);
    else pick(item.id);
  };
  const currentIsSheet = current?.data.type === "sheets";
  const currentIsDoc = current?.data.type === "docs";

  // The title bar element shared by desktop (editable input) and phone (tappable full title).
  const homeSearch = !current && view === "Home" ? (
    <input ref={query} className="search home-search" aria-label="Search everything" placeholder={`Search everything      ${modKey} K`} value={search} onChange={(e) => find(e.target.value)} />
  ) : null;
  const titleEl = current ? (
    phone ? (
      <button type="button" className="title-btn" onClick={() => setTitleOpen(true)} title={current.data.name} aria-label={`Document title: ${current.data.name}. Tap for details and rename.`}>
        <span>{current.data.name}</span>
        <span aria-hidden className="title-btn-caret">✎</span>
      </button>
    ) : (
      <input aria-label="Title" className="title" value={current.data.name} onChange={(e) => change(current, { ...current.data, name: e.target.value })} />
    )
  ) : (
    <label className="file-search">
      <BrowserIcon name="search" />
      <input ref={query} className="search" type="search" aria-label={`Search ${app === "drive" ? "files" : app === "docs" ? "documents" : "spreadsheets"}`} placeholder={phone ? "Search" : `Search ${app === "drive" ? "files" : app === "docs" ? "documents" : "spreadsheets"}`} value={search} onChange={(e) => { find(e.target.value); setChecked(new Set()); }} />
      {search ? <button type="button" aria-label="Clear search" onClick={() => (find(""), query.current?.focus())}>×</button> : !phone && <kbd>{modKey} K</kbd>}
    </label>
  );

  return (
    <main
      className="suite suite--rail"
      data-product={view === "Home" && !current ? "home" : app}
      data-screen={current ? "editor" : view === "Home" ? "dashboard" : "library"}
      data-editing={current?.data.type === "docs" || current?.data.type === "sheets" ? current.data.type : undefined}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) act(() => receive(Array.from(e.dataTransfer.files)));
      }}
    >
      <AppRail
        current={view === "Home" && !current ? "home" : app}
        beforeSwitch={flush}
        onSearch={() => setPalette(true)}
        onSettings={() => account(() => setSettings(true))}
        onAccount={() => account(() => onOpenSecurity())}
        accountInitial={me.user.email[0]}
        accountLabel={me.user.email}
      />
      <input
        hidden
        type="file"
        ref={input}
        multiple={!current && app === "drive"}
        accept={current || app === "drive" ? undefined : app === "docs" ? documentAccept : spreadsheetAccept}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          act(() => receive(files));
        }}
      />
      <header className="mast">
        <AppMenuButton />
        {!current && view !== "Home" && (
          <button type="button" className="mobile mast-menu-btn" aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu} onClick={() => toggle(!menu)}>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" stroke="currentColor" strokeWidth="1.8"><path d="M2 5h16M2 10h16M2 15h16" /></svg>
          </button>
        )}
        {current && (
          <button
            type="button"
            className="mast-back" aria-label="Back to library"
            disabled={transferring}
            onClick={() =>
              account(() => {
                open("");
                history.replaceState(null, "", location.pathname);
                say("");
              })
            }
          >
            ← <span className="max-sm:hidden">Back</span>
          </button>
        )}
        <SuiteWordmark product={view === "Home" && !current ? "Home" : app === "drive" ? "Drive" : app === "docs" ? "Docs" : "Sheets"} />
        {view === "Home" && !current ? homeSearch : titleEl}
        <span className="status" aria-live="polite" key={status}>
          {status}
        </span>
        {current && (
          <button type="button" className="mast-action editor-share" onClick={() => setSharing(current.id)} title="Share a read-only link">
            Share
          </button>
        )}
        {current && (
          <button type="button" className="mast-action max-sm:hidden" onClick={() => choose(true)} title="Attach a file from Drive">
            ＋ <span>Attach</span>
          </button>
        )}
        {!phone && <ThemePicker />}
        {!phone && (
          <button type="button" className="settings-btn" aria-label="Settings" title="Settings" onClick={() => account(() => setSettings(true))}>
            <Icon name="settings" />
            <span className="max-lg:hidden">Settings</span>
          </button>
        )}
        {!current && view !== "Home" && (
          <div className="mobile-new-wrap" data-new-menu>
            <button type="button" className="mast-primary mobile" aria-label={primaryLabel} title={primaryLabel} aria-expanded={newMenu} onClick={() => setNewMenu((v) => !v)}>
              <BrowserIcon name="plus" /><span className="primary-label">New</span>
            </button>
            {phone && newMenu && newMenuOptions}
          </div>
        )}
        {current && phone ? (
          <button type="button" className="mast-more" aria-label="More actions" onClick={() => setMoreMenu(true)}>
            •••
          </button>
        ) : (
          <AccountMenu me={me} onAccount={() => account(() => onOpenSecurity())} onSettings={() => account(() => setSettings(true))} onLogout={() => account(onLogout)} />
        )}
      </header>
      {transferring && (
        <div
          className="upload-progress"
          role="progressbar"
          aria-label={status || "Uploading"}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={uploadPct == null ? undefined : Math.round(uploadPct * 100)}
        >
          <span className="up-vault" aria-hidden>
            <svg width="16" height="16" viewBox="0 0 16 16" shapeRendering="crispEdges">
              <path d="M2 3h12v10H2zM4 6h8v4H4zM7 7h2v2H7z" fill="currentColor" fillRule="evenodd" />
            </svg>
          </span>
          <span className="up-track" aria-hidden>
            {Array.from({ length: 28 }, (_, i) => (
              <i key={i} style={uploadPct == null ? undefined : { opacity: i / 28 <= uploadPct ? 1 : 0.16 }} />
            ))}
          </span>
          <span className="up-file" aria-hidden>
            ↑
          </span>
        </div>
      )}
      {error && (
        <div role="alert">
          {error} <button onClick={() => (pending.current ? act(flush) : location.reload())}>Retry</button>
          {pending.current && (
            <button
              onClick={() => {
                const draft = pending.current;
                if (draft) download(draft.data.name + ".json", new Blob([JSON.stringify(draft.data)]));
              }}
            >
              Export unsaved draft
            </button>
          )}
          {pending.current && (
            <button
              onClick={() => {
                void (async () => {
                  if (await askConfirm("Discard local edits and load the saved item?", "Discard")) {
                    const draft = pending.current;
                    pending.current = null;
                    clearTimeout(timer.current);
                    if (draft) void local.remove(key + draft.id).then(() => location.reload());
                  }
                })();
              }}
            >
              Discard local edits
            </button>
          )}
        </div>
      )}
      {uploads.map((k) => (
        <div key={k} className="tools">
          Interrupted upload
          <button
            disabled={transferring}
            onClick={() =>
              act(async () => {
                busy(true);
                try {
                  const i = await resume(k, report);
                  replace(i);
                  if (current) attach(i.id);
                  say("");
                  await usage();
                } finally {
                  busy(false);
                  setUploadPct(null);
                  await checkUploads();
                }
              })
            }
          >
            Resume
          </button>
          <button
            disabled={transferring}
            onClick={() =>
              act(async () => {
                await cancelUpload(k);
                await checkUploads();
                await usage();
              })
            }
          >
            Discard
          </button>
        </div>
      ))}
      {used <= limit && used >= limit * 0.8 && (
        <div role="status" className="tools">
          {used === limit ? "Storage full" : Math.floor((used / limit) * 100) + "% of storage used"}{" "}
          <button onClick={() => account(() => onOpenSecurity("plan"))}>Manage storage</button>
        </div>
      )}
      {used > limit && (
        <div role="alert">
          Over the storage limit. Download or remove items before cleanup. <button onClick={() => account(() => onOpenSecurity("plan"))}>View deadline</button>
          <button onClick={() => reviewing(true)}>Review cleanup</button>
        </div>
      )}
      {review && (
        <Modal close={() => reviewing(false)}>
          <Review names={names.current} limit={limit} />
        </Modal>
      )}
      {current ? (
        <>
          {current.data.type !== "docs" && !!current.data.links?.length && (
            <div className="attachments">
              {current.data.links.map((id) => {
                const i = items.find((v) => v.id === id);
                return (
                  <div key={id}>
                    {i && !i.data.driveTrash ? (
                      <>
                        <button onClick={() => pick(id)}>{i.data.name}</button>
                        {kindOf(i) === "image" && <ImageThumb item={i} />}
                      </>
                    ) : (
                      "Attachment unavailable"
                    )}
                    <button title="Remove attachment" onClick={() => change(current, { ...current.data, links: current.data.links?.filter((k) => k !== id) })}>
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {current.data.type === "docs" ? (
            <Docs key={current.id} data={current.data} change={(d) => change(current, d)} items={items} onOpenAttachment={(id) => pick(id)} insertRef={docsInsert} />
          ) : (
            <Suspense fallback={<p className="p-4">Opening spreadsheet…</p>}>
              <Sheets
                key={current.id}
                data={current.data}
                register={registerSheets}
                change={(ironcalc) => {
                  const item = pending.current ?? latest.current;
                  if (item?.id === current.id) change(item, { ...item.data, tabs: undefined, ironcalc });
                }}
              />
            </Suspense>
          )}
        </>
      ) : (
        <div className="workspace">
          {menu && view !== "Home" && <button type="button" className="rail-scrim" aria-label="Close menu" onClick={() => toggle(false)} />}
          {view !== "Home" && (
          <aside className={"rail " + (menu ? "expanded" : "")}>
            <button type="button" className="rail-close mobile" aria-label="Close menu" onClick={() => toggle(false)}>
              <Icon name="x" />
              <span>Close</span>
            </button>
              <div ref={newMenuRef} data-new-menu className="browser-new-wrap" onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setNewMenu(false); }}>
                <button className="solid browser-new" type="button" aria-expanded={newMenu} onClick={() => { if (phone) { toggle(false); setNewMenu(true); } else setNewMenu((v) => !v); }}>
                  <BrowserIcon name="plus" /> New
                </button>
                {!phone && newMenu && newMenuOptions}
              </div>
            <nav aria-label="Library">
              {((app === "drive"
                ? ([
                    ["My files", "file"],
                    ["Attachments", "archive"],
                    ["Recent", "undo"],
                    ["Starred", "pin"],
                    ["Trash", "trash"],
                  ] as [string, IconName][])
                : ([
                    ["My files", "file"],
                    ["Recent", "undo"],
                    ["Starred", "pin"],
                    ["Trash", "trash"],
                  ] as [string, IconName][])) as [string, IconName][]).map(([v, icon]) => (
                <button
                  key={v}
                  className="suite-nav-item"
                  data-on={view === v && !folder}
                  aria-current={view === v && !folder ? "page" : undefined}
                  onClick={() => {
                    home("", v);
                    toggle(false);
                  }}
                >
                  <BrowserNavIcon name={icon} />
                  {labelFor(v)}
                </button>
              ))}
            </nav>
            {app === "drive" && (
              <div className="folders smart-folders">
                <small>SMART FOLDERS</small>
                {SMART_FOLDERS.map(([v, icon]) => (
                  <button
                    key={v}
                    className="suite-nav-item"
                    aria-current={view === v ? "page" : undefined}
                    data-on={view === v}
                    onClick={() => {
                      home("", v);
                      toggle(false);
                    }}
                  >
                    <BrowserNavIcon name={icon} />
                    {v}
                    {v === "Duplicates" && dupGroups ? <span className="rail-count">{dupIds.size}</span> : null}
                  </button>
                ))}
              </div>
            )}
            {app === "drive" && folders.length > 0 && (
              <div className="folders">
                <small>FOLDERS</small>
                {folders.map((f) => (
                  <button
                    key={f.id}
                    className="suite-nav-item"
                    aria-current={folder === f.id ? "page" : undefined}
                    data-on={folder === f.id}
                    onClick={() => {
                      home(f.id);
                      toggle(false);
                    }}
                  >
                    {f.data.icon && PIXEL_ICON_NAMES.includes(f.data.icon) ? (
                      <span style={f.data.color ? { color: f.data.color } : undefined} className="folder-ico">
                        <PixelIcon name={f.data.icon} size={14} />
                      </span>
                    ) : (
                      <span style={f.data.color ? { color: f.data.color } : undefined} className="folder-ico">
                        <BrowserNavIcon name="folder" />
                      </span>
                    )}
                    {parents(f.id)
                      .map((p) => p.data.name)
                      .join(" / ")}
                  </button>
                ))}
              </div>
            )}
            <button className="quota" onClick={() => (toggle(false), setStorageOpen(true))} title="See what uses your storage">
              <small>ACCOUNT STORAGE</small>
              <div>
                <i style={{ width: Math.min(100, (100 * used) / limit) + "%" }} />
              </div>
              {formatBytes(used)} of {formatBytes(limit)} <span aria-hidden>›</span>
            </button>
            <div className="rail-actions">
              <button onClick={() => account(() => setSettings(true))}>Settings</button>
              <button onClick={() => account(onLogout)}>Sign out</button>
            </div>
          </aside>
          )}
          <section className={"library" + (view === "Home" ? " library--home" : "")}>
            {view === "Home" ? (
              <HomeDashboard me={me} items={items} onOpenItem={openHomeItem} search={search} />
            ) : (
              <>
                <div className="crumb">
                  {folder && app !== "drive" && (
                    <button aria-label="Back to parent folder" onClick={() => home(folderItem?.data.parent ?? "")}>
                      ←
                    </button>
                  )}
                  <div className="crumb-title">
                    {folder && app === "drive" && !search && (
                      <nav className="folder-breadcrumbs" aria-label="Folder path">
                        <button type="button" onClick={() => home()}>My files</button>
                        {parents(folder).slice(0, -1).map((p) => (
                          <span key={p.id}><span aria-hidden>›</span><button type="button" onClick={() => home(p.id)}>{p.data.name}</button></span>
                        ))}
                      </nav>
                    )}
                    <h1>{search ? "Search results" : folder ? (folderItem?.data.name ?? "Folder") : labelFor(view)}</h1>
                    <span className="crumb-sub">
                      {view === "Duplicates"
                        ? dupBusy
                          ? "Checking for identical files…"
                          : dupFailed && !dupGroups?.length
                            ? "Scan incomplete"
                            : `${dupGroups?.length ?? 0} ${dupFailed ? "verified" : "duplicate"} ${dupGroups?.length === 1 ? "group" : "groups"} · ${extraCopies} extra ${extraCopies === 1 ? "copy" : "copies"}`
                        : view === "Attachments"
                          ? "Files that belong to other prefill apps"
                          : folder
                            ? `${visible.length} ${visible.length === 1 ? "item" : "items"} · encrypted`
                            : `${visible.length} ${visible.length === 1 ? "item" : "items"}${search ? ` matching “${search}”` : ""}`}
                    </span>
                  </div>
                  <div className="crumb-tools">
                    {app === "drive" && view !== "Trash" && (
                      <select aria-label="Filter by type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                        <option value="all">All types</option>
                        <option value="images">Images</option>
                        <option value="documents">Documents</option>
                        <option value="spreadsheets">Spreadsheets</option>
                        <option value="pdf">PDFs</option>
                        <option value="epub">EPUBs</option>
                        <option value="audio">Audio</option>
                        <option value="video">Video</option>
                        <option value="other">Other</option>
                      </select>
                    )}
                    {view === "Attachments" && (
                      <select aria-label="Filter by app" value={source} onChange={(e) => filter(e.target.value)}>
                        <option value="">All apps</option>
                        {["notes", "journal", "tasks", "docs", "sheets"].map((s) => (
                          <option key={s} value={s}>
                            {appLabel(s)}
                          </option>
                        ))}
                      </select>
                    )}
                    <select aria-label="Sort by" value={sort} onChange={(e) => order(e.target.value)}>
                      {["Updated", "Name", "Size"].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                    <div className="layout-toggle" role="group" aria-label="Layout">
                      <button type="button" aria-pressed={layout === "list"} title="List view" aria-label="List view" onClick={() => setLayout("list")}>
                        <BrowserIcon name="list" />
                      </button>
                      <button type="button" aria-pressed={layout === "grid"} title="Grid view" aria-label="Grid view" onClick={() => setLayout("grid")}>
                        <BrowserIcon name="grid" />
                      </button>
                    </div>
                  </div>
                </div>

                {view === "Large files" && (
                  <div className="large-file-size">
                    <label>
                      Files over
                      <input
                        type="number"
                        min="1"
                        step="any"
                        aria-label="Files over (MB)"
                        aria-invalid={!largeEnough}
                        aria-describedby={!largeEnough ? "file-size-hint" : undefined}
                        value={sizeMB}
                        onChange={(e) => changeSize(e.target.value)}
                      />
                      MB
                    </label>
                    <div>
                      {[10, 100].map((size) => (
                        <button type="button" key={size} aria-pressed={Number(sizeMB) === size} onClick={() => changeSize(String(size))}>
                          {size} MB
                        </button>
                      ))}
                      <button type="button" disabled={sizeMB === "1"} onClick={() => changeSize("1")}>Reset</button>
                    </div>
                  </div>
                )}

                {view === "Duplicates" && dupFailed > 0 && (
                  <div role="status" className="tools">
                    Scan incomplete: {dupFailed} {dupFailed === 1 ? "file" : "files"} could not be checked. Any verified duplicates are shown below.
                    {" "}<button type="button" disabled={dupBusy} onClick={() => setDupRetry((n) => n + 1)}>Retry scan</button>
                  </div>
                )}

                {!search && !folder && view === "My files" && app === "docs" && <DocsHome docs={allDocs} onOpen={(i) => act(() => edit(i))} onCreate={() => act(() => create("docs"))} onTemplate={(t) => act(() => create("docs", undefined, t))} />}
                {!search && !folder && view === "My files" && app === "sheets" && <SheetsHome sheets={allSheets} onOpen={(i) => act(() => edit(i))} onCreate={() => act(() => create("sheets"))} onTemplate={(t) => act(() => create("sheets", undefined, t))} />}

                {!(view === "My files" && !search && !folder && app !== "drive" && visible.length === 0) && (
                  <>
          {checked.size > 0 && (
            <div className="bulk-bar" role="region" aria-label="Bulk actions">
              {APP_ID === "drive" ? <BulkSelectionSummary count={checked.size} fileBytes={fileBytes} /> : <b>{checked.size} selected</b>}
              {view === "Trash" ? (
                <button type="button" onClick={() => act(async () => { for (const i of checkedTrash) await trash(i, false); setChecked(new Set()); })}>Restore</button>
              ) : <>
              <button type="button" onClick={() => act(bulkStar)}>
                {allStarred ? "★ Unstar" : "☆ Star"}
              </button>
              {checkedFiles.length > 0 && (
                <button type="button" onClick={() => act(bulkDownload)}>
                  ↓ Download
                </button>
              )}
              <button type="button" onClick={() => setBulkMove(true)}>
                Move…
              </button>
              <button type="button" className="danger" onClick={() => act(bulkTrash)}>
                Move to Trash
              </button>
              </>}
              <button type="button" className="bulk-clear" aria-label="Clear selection" onClick={() => setChecked(new Set())}>
                ×
              </button>
            </div>
          )}
                    <div className="listing-head">
                      <label className="check-wrap">
                        <input type="checkbox" aria-label="Select all visible items" checked={allVisibleChecked} onChange={toggleAll} />
                        <span aria-hidden className="pixel-check" />
                      </label>
                      <h2 className="listing-title">
                        {app === "docs" && view === "My files" ? "All documents" : app === "sheets" && view === "My files" ? "All spreadsheets" : view === "Trash" ? "Trash" : view === "Starred" ? "Starred" : view === "Attachments" ? "Attachments" : view === "Recent" ? "Recent" : folder ? folderItem?.data.name : view === "My files" ? "All files" : view}
                      </h2>
                      {app === "drive" && view === "My files" && !search && (
                        <button className="mast-action" onClick={() => act(() => exportFolder(items, folder, say))}>
                          Export folder
                        </button>
                      )}
                    </div>
                    {layout === "list" ? (
                      <>
                        <div className={`listing labels${app !== "drive" ? " no-size" : ""}`}>
                          <span />
                          <span><button type="button" onClick={() => order("Name")} aria-label="Sort by name">Name {sort === "Name" && "↓"}</button></span>
                          <span>{app === "docs" ? "Words" : app === "sheets" ? "Sheets" : "App"}</span>
                          {app === "drive" && <span>Size</span>}
                          <span><button type="button" onClick={() => order("Updated")} aria-label="Sort by last modified">Last modified {sort === "Updated" && "↓"}</button></span>
                          <span />
                          <span />
                        </div>
                        {visible.map((i, index) => {
                          const d = i.data;
                          const t = d.type;
                          const kind = kindOf(i);
                          const linksFor = usedIn(i);
                          const sub =
                            t === "folder"
                              ? `${items.filter((v) => v.data.parent === i.id && !v.data.driveTrash).length} items`
                              : app === "docs" || t === "docs"
                                ? `${docWords(d)} words · ${privateMode ? "Document" : excerpt(docText(d), 72) || "Empty document"}`
                                : t === "sheets"
                                  ? `Spreadsheet · ${linksFor.length ? `used in ${linksFor[0].name}` : "in Drive"}`
                                  : linksFor[0]
                                    ? `${appLabel(linksFor[0].app)} · ${linkLabel(linksFor[0].name)}`
                                    : `${appLabel(i.source)} file`;
                          const on = checked.has(i.id);
                          const middle = app === "docs" ? (t === "docs" ? String(docWords(d)) : "—") : app === "sheets" ? (t === "sheets" ? "1+" : "—") : appLabel(t === "docs" || t === "sheets" ? t : i.source);
                          const linkOpen = (e: React.MouseEvent) => {
                            if (t === "docs" || t === "sheets") {
                              if (t === app) {
                                e.preventDefault();
                                act(() => edit(i));
                              } else void switchApp(e as React.MouseEvent<HTMLAnchorElement>, t);
                            }
                          };
                          const row = (
                            <div
                              key={i.id}
                              className={`listing${on ? " is-checked" : ""}${app !== "drive" ? " no-size" : ""}`}
                              onClickCapture={(e) => {
                                if (app === "drive" && !phone && (e.target as Element).closest(".listing-main")) {
                                  e.preventDefault(); e.stopPropagation(); selectRow(i.id, e);
                                }
                              }}
                              onDoubleClickCapture={(e) => {
                                if (app === "drive" && !phone && (e.target as Element).closest(".listing-main")) {
                                  e.preventDefault(); e.stopPropagation(); paletteOpenItem(i);
                                }
                              }}
                              onContextMenu={(e) => { e.preventDefault(); showFileMenu(i.id, e.clientX, e.clientY); }}
                              tabIndex={0}
                              onFocus={() => undefined}
                              onKeyDown={(e) => {
                                if (e.key === " " && e.target === e.currentTarget) {
                                  e.preventDefault();
                                  checkOne(i.id);
                                }
                                if (e.key === "Enter" && e.target === e.currentTarget) { e.preventDefault(); paletteOpenItem(i); }
                              }}
                            >
                              <label className="check-wrap" onClick={(e) => e.stopPropagation()}>
                                <input type="checkbox" aria-label={`Select ${d.name || "Untitled"}`} checked={on} onChange={() => checkOne(i.id)} />
                                <span aria-hidden className="pixel-check" />
                              </label>
                              <div className="listing-name">
                                {t === "docs" || t === "sheets" ? (
                                  <a href={"/" + t + "/#" + i.id} onClick={linkOpen} className="listing-main">
                                    <span className="row-thumb">
                                      {kind === "image" && !privateMode ? <ImageThumb item={i} /> : <BrowserFileIcon kind={kind} />}
                                    </span>
                                    <span className="row-text">
                                      <b>{d.name || "Untitled"}</b>
                                      <small>
                                        {sub}
                                        <span className="row-sub-mobile"> · {fmtWhen(d.updated ?? d.created)}</span>
                                      </small>
                                    </span>
                                  </a>
                                ) : (
                                  <button type="button" className="listing-main" onClick={() => (t === "folder" && !d.driveTrash ? home(i.id) : pick(i.id))}>
                                    <span className="row-thumb">{kind === "image" && !privateMode ? <ImageThumb item={i} /> : <BrowserFileIcon kind={kind} />}</span>
                                    <span className="row-text">
                                      <b>{d.name || "Untitled"}</b>
                                      <small>
                                        {sub}
                                        <span className="row-sub-mobile"> · {fmtWhen(d.updated ?? d.created)}</span>
                                      </small>
                                    </span>
                                  </button>
                                )}
                              </div>
                              <span className="col-mid">{middle}</span>
                              {app === "drive" && <span className="col-size">{d.size ? formatBytes(d.size) : kind === "image" || t === "docs" || t === "sheets" ? fmtBytes(itemBytes(i)) : "—"}</span>}
                              <span className="col-date">{fmtWhen(d.updated ?? d.created)}</span>
                              <button
                                type="button"
                                className="star-btn"
                                title={d.star ? "Unstar" : "Star"}
                                aria-label={d.star ? `Unstar ${d.name}` : `Star ${d.name}`}
                                aria-pressed={!!d.star}
                                onClick={(e) => {
                                  if (!d.star) burstOn(e.currentTarget, { count: 18, distance: 44, size: 4 });
                                  act(() => save({ ...i, data: { ...d, star: !d.star } }));
                                }}
                              >
                                <BrowserIcon name="star" />
                              </button>
                              <button type="button" className="more-btn" aria-label={"Actions for " + d.name} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); showFileMenu(i.id, r.right - 210, r.bottom + 4); }}>
                                <BrowserIcon name="more" />
                              </button>
                            </div>
                          );
                          if (view === "Duplicates" && dupGroups) {
                            const g = dupGroups.find((grp) => grp.some((x) => x.id === i.id));
                            const first = g && !g.some((file) => file.id === visible[index - 1]?.id);
                            return (
                              <div key={i.id} className="dup-item">
                                {first && (
                                  <div className="dup-head">
                                    <b>{g!.length} identical copies</b>
                                    <span>
                                      {g!.length - 1} extra {g!.length - 1 === 1 ? "copy uses" : "copies use"} {fmtBytes(itemBytes(g![0]) * (g!.length - 1))}. Check where each file is used before removing copies.
                                    </span>
                                  </div>
                                )}
                                {row}
                              </div>
                            );
                          }
                          return row;
                        })}
                      </>
                    ) : (
                      <div className="card-grid">
                        {visible.map((i) => {
                          const d = i.data;
                          const t = d.type;
                          const kind = kindOf(i);
                          const on = checked.has(i.id);
                          const linksFor = usedIn(i);
                          const sub =
                            t === "folder"
                              ? `Folder · ${items.filter((v) => v.data.parent === i.id && !v.data.driveTrash).length} items`
                              : t === "docs"
                                ? `${docWords(d)} words · ${fmtWhen(d.updated ?? d.created)}`
                                : t === "sheets"
                                  ? `Spreadsheet · ${fmtWhen(d.updated ?? d.created)}`
                                  : `${linksFor[0] ? `${appLabel(linksFor[0].app)} · ${linkLabel(linksFor[0].name)}` : `${appLabel(i.source)} file`} · ${fmtWhen(d.updated ?? d.created)}`;
                          return (
                            <div key={i.id} className={`file-card${on ? " is-checked" : ""}`} tabIndex={0}
                              onClickCapture={(e) => { if (app === "drive" && !phone && (e.target as Element).closest(".card-open")) { e.preventDefault(); e.stopPropagation(); selectRow(i.id, e); } }}
                              onDoubleClickCapture={(e) => { if (app === "drive" && !phone && (e.target as Element).closest(".card-open")) { e.preventDefault(); e.stopPropagation(); paletteOpenItem(i); } }}
                              onContextMenu={(e) => { e.preventDefault(); showFileMenu(i.id, e.clientX, e.clientY); }}
                              onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === " ") { e.preventDefault(); checkOne(i.id); } if (e.target === e.currentTarget && e.key === "Enter") { e.preventDefault(); paletteOpenItem(i); } }}>
                              <label className="check-wrap card-check">
                                <input type="checkbox" aria-label={`Select ${d.name || "Untitled"}`} checked={on} onChange={() => checkOne(i.id)} />
                                <span aria-hidden className="pixel-check" />
                              </label>
                              <button
                                type="button"
                                className="card-open"
                                onClick={() => (t === "docs" || t === "sheets" ? (t === app ? act(() => edit(i)) : void handOffTo(t, "/" + t + "/#" + i.id)) : t === "folder" ? home(i.id) : pick(i.id))}
                              >
                                <span className="card-preview">
                                  {kind === "image" && !privateMode ? (
                                    <ImageThumb item={i} className="card-thumb-img" />
                                  ) : t === "sheets" && !privateMode ? (
                                    <SheetThumb data={d} version={i.version} />
                                  ) : t === "docs" && !privateMode ? (
                                    <span className="card-doc-preview">{excerpt(docText(d), 130) || "Empty document"}</span>
                                  ) : privateMode ? (
                                    <span className="card-concealed">Hidden in Private mode</span>
                                  ) : (
                                    <BrowserFileIcon kind={kind} />
                                  )}
                                </span>
                                <span className="card-name">{d.name || "Untitled"}</span>
                                <span className="card-sub">{sub}</span>
                              </button>
                              <div className="card-actions">
                                <button
                                  type="button"
                                  className="star-btn"
                                  aria-label={d.star ? `Unstar ${d.name}` : `Star ${d.name}`}
                                  aria-pressed={!!d.star}
                                  onClick={(e) => {
                                    if (!d.star) burstOn(e.currentTarget, { count: 18, distance: 44, size: 4 });
                                    act(() => save({ ...i, data: { ...d, star: !d.star } }));
                                  }}
                                >
                                  <BrowserIcon name="star" />
                                </button>
                                <button type="button" className="more-btn" aria-label={"Actions for " + d.name} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); showFileMenu(i.id, r.right - 210, r.bottom + 4); }}>
                                  <BrowserIcon name="more" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {!visible.length && (
                      <div className="empty">
                        <AppGlyph id={app} size={48} />
                        <h2>
                          {search
                            ? "No matching files"
                            : view === "Duplicates"
                              ? dupBusy
                                ? "Checking for duplicates…"
                                : dupFailed > 0
                                  ? "Duplicate scan incomplete"
                                  : "No duplicates found"
                              : view === "My files"
                                ? "Nothing here yet"
                                : view === "Images" || view === "PDFs" || view === "Large files" || view === "Recently modified"
                                  ? `No ${view.toLowerCase()}`
                                  : view + " is empty"}
                        </h2>
                        {view === "Large files" && (
                          <p id="file-size-hint" role="status">
                            {!largeEnough
                              ? "Enter a size of at least 1 MB."
                              : `No files over ${sizeMB} MB match. Try a smaller size or change your filters.`}
                          </p>
                        )}
                        {view === "My files" && !search && app === "drive" && (
                          <button className="solid empty-btn" onClick={trigger}>
                            Drop files here or browse
                          </button>
                        )}
                        {view === "My files" && !search && app !== "drive" && (
                          <button className="solid empty-btn" onClick={() => act(() => create(app))}>
                            Create your first {app === "docs" ? "document" : "spreadsheet"}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </section>
          {phone && view !== "Home" && !checked.size && (
            <nav className="library-tabs" aria-label="Library shortcuts">
              {(["My files", "Recent", "Starred", "Trash"] as const).map((v, i) => (
                <button type="button" key={v} aria-label={labelFor(v)} aria-current={view === v && !folder && !search ? "page" : undefined} onClick={() => home("", v)}>
                  <BrowserNavIcon name={([ "file", "undo", "pin", "trash" ] as const)[i]} />
                  {v === "My files" ? (app === "drive" ? "Files" : app === "docs" ? "Docs" : "Sheets") : v}
                </button>
              ))}
            </nav>
          )}

        </div>
      )}
      {fileMenu && menuFor && (
        <div ref={fileMenuRef} className="browser-file-menu" role="menu" aria-label={`Actions for ${menuFor.data.name}`} style={{ left: fileMenu.x, top: fileMenu.y }}
          onKeyDown={(e) => {
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
            buttons[next]?.focus();
          }}>
          {menuFor.data.driveTrash ? (
            <button role="menuitem" onClick={() => { setFileMenu(null); act(() => trash(menuFor, false)); }}>Restore</button>
          ) : <>
            <button role="menuitem" onClick={() => { setFileMenu(null); if (menuFor.data.type === "folder") home(menuFor.id); else paletteOpenItem(menuFor); }}>Open</button>
            <button role="menuitem" onClick={() => { setFileMenu(null); act(async () => { const name = (await ask("Rename", menuFor.data.name, "Rename"))?.trim(); if (name) await save({ ...menuFor, data: { ...menuFor.data, name } }); }); }}>Rename…</button>
            <button role="menuitem" onClick={() => { setFileMenu(null); pick(menuFor.id); moving(true); }}>Move to…</button>
            {(isFile(menuFor) || menuFor.data.type === "docs" || menuFor.data.type === "sheets") && <button role="menuitem" onClick={() => { setFileMenu(null); setSharing(menuFor.id); }}>Share</button>}
            <button role="menuitem" onClick={() => { setFileMenu(null); act(() => save({ ...menuFor, data: { ...menuFor.data, star: !menuFor.data.star } })); }}>{menuFor.data.star ? "Remove from starred" : "Add to starred"}</button>
            <button role="menuitem" className="danger" onClick={() => { setFileMenu(null); act(() => trash(menuFor)); }}>Move to Trash…</button>
          </>}
          <button role="menuitem" onClick={() => { setFileMenu(null); pick(menuFor.id); }}>File details</button>
        </div>
      )}
      {bulkMove && (
        <Modal close={() => setBulkMove(false)}>
          <h2>Move {checkedItems.length} items</h2>
          <div className="dialog-actions">
            {["", ...folders.filter((f) => !moveWouldCycle(moveNodes, checkedIds, f.id)).map((f) => f.id)].map((id) => (
              <button type="button" className="choice" key={id || "root"} onClick={() => act(() => bulkMoveTo(id))}>
                My files {id ? "/ " + parents(id).map((p) => p.data.name).join(" / ") : ""}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {palette && <SuitePalette items={items.filter((i) => !i.data.driveTrash)} commands={paletteCommands} onOpenItem={paletteOpenItem} onClose={() => setPalette(false)} />}
      {storageOpen && <Modal close={() => setStorageOpen(false)} label="Account storage"><StorageBreakdown items={items} used={used} limit={limit} onClose={() => setStorageOpen(false)} onPlan={() => account(() => onOpenSecurity("plan"))} /></Modal>}
      {moreMenu && phone && current && (
        <div className="phone-more-sheet" role="dialog" aria-modal="true" aria-label="More actions" onClick={(e) => e.target === e.currentTarget && setMoreMenu(false)}>
          <div className="phone-sheet">
            <div className="phone-sheet-head">
              <strong className="truncate">{current.data.name}</strong>
              <button type="button" aria-label="Close" onClick={() => setMoreMenu(false)}>
                ×
              </button>
            </div>
            <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), setSharing(current.id))}>
              Share view-only link
            </button>
            <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), choose(true))}>
              Attach a file from Drive
            </button>
            {currentIsSheet && (
              <>
                <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), sheetsApi.current?.exportFile("xlsx"))}>
                  Export XLSX
                </button>
                <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), sheetsApi.current?.exportFile("csv"))}>
                  Export values · CSV
                </button>
                <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), sheetsApi.current?.exportFile("selection-csv"))}>
                  Export selection · CSV
                </button>
                <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), sheetsApi.current?.exportFile("png"))}>
                  Export selection · PNG
                </button>
              </>
            )}
            {currentIsDoc && (
              <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), window.print())}>
                Print / PDF
              </button>
            )}
            <div className="phone-sheet-label">Theme</div>
            <div className="phone-theme-row">
              <ThemePicker />
            </div>
            <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), setSettings(true))}>
              Settings
            </button>
            <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), account(() => onOpenSecurity()))}>
              Account &amp; security
            </button>
            <button type="button" className="phone-row danger" onClick={() => (setMoreMenu(false), account(onLogout))}>
              Sign out
            </button>
          </div>
        </div>
      )}
      {titleOpen && current && (
        <Modal close={() => setTitleOpen(false)} label="Document details">
          <div className="title-sheet">
            <h2>Document</h2>
            <label className="title-sheet-field">
              <span>Name</span>
              <input
                aria-label="Full document name"
                defaultValue={current.data.name}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const v = (e.target as HTMLInputElement).value.trim();
                    if (v && v !== current.data.name) change(current, { ...current.data, name: v });
                    setTitleOpen(false);
                  }
                }}
                id="title-sheet-input"
              />
            </label>
            <p className="title-sheet-loc">
              <b>Location:</b> My files {parents(current.data.parent ?? "").length ? "/ " + parents(current.data.parent ?? "").map((p) => p.data.name).join(" / ") : ""}
            </p>
            <p className="title-sheet-meta">
              {current.data.type === "docs" ? `${docWords(current.data)} words · ${fmtWhen(current.data.updated ?? current.data.created)}` : `Spreadsheet · ${fmtWhen(current.data.updated ?? current.data.created)}`}
            </p>
            <div className="dialog-actions">
              <button
                type="button"
                className="solid"
                onClick={() => {
                  const el = document.getElementById("title-sheet-input") as HTMLInputElement | null;
                  const v = el?.value.trim();
                  if (v && v !== current.data.name) change(current, { ...current.data, name: v });
                  setTitleOpen(false);
                }}
              >
                Rename
              </button>
              <button type="button" onClick={() => setTitleOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}
      {picker && (
        <Modal close={() => choose(false)}>
          <h2>Choose from Drive</h2>
          <button className="solid" onClick={trigger}>
            Upload a file
          </button>
          {items
            .filter((i) => isFile(i) && !i.data.driveTrash)
            .map((i) => (
              <button className="choice" key={i.id} onClick={() => attach(i.id)}>
                {i.data.name}
              </button>
            ))}
        </Modal>
      )}
      {file && (
        <FileDialog
          item={file}
          items={items}
          usedIn={usedIn(file)}
          parents={parents}
          move={move}
          onToggleMove={() => moving(!move)}
          onClose={closeFile}
          onShare={() => {
            const id = file.id;
            closeFile();
            setSharing(id);
          }}
          onSave={(next) => act(async () => { await save(next); closeFile(); })}
          onRename={async () => {
            const name = (await ask("Rename", file.data.name, "Rename"))?.trim();
            if (name) act(() => save({ ...file, data: { ...file.data, name } }));
          }}
          onDownload={() => act(async () => download(file.data.name, new Blob([(await bytes(file)) as BlobPart])))}
          onOpenAsCopy={() =>
            act(async () => {
              if ((file.data.size ?? 0) > 10 * 1024 * 1024) throw Error("Import limit is 10 MB.");
              const data = await bytes(file);
              if (data.length > 10 * 1024 * 1024) throw Error("Import limit is 10 MB.");
              const type = workspaceFileType(file.data.name);
              if (!type) throw Error("This file cannot be opened as a document or spreadsheet.");
              await create(type, new File([data as BlobPart], file.data.name));
            })
          }
          onSwitchDoc={(appId, id) => {
            closeFile();
            if (appId === app) {
              const it = items.find((x) => x.id === id);
              if (it) void edit(it);
            } else void handOffTo(appId as "docs" | "sheets", "/" + appId + "/#" + id);
          }}
          onTrash={() => act(() => trash(file))}
          onRestore={() => act(() => trash(file, false))}
          onDeleteForever={(askFirst) =>
            act(async () => {
              if (askFirst && !(await askConfirm("Permanently delete " + file.data.name + " everywhere? " + (bookFormat(file) ? "Reading notes will also be deleted. " : "") + "This cannot be undone.", "Delete permanently"))) return;
              await remove(file);
              for (const row of readings.filter((r) => r.data.file === bookKey(file))) {
                await removeReading(row);
                await local.remove("books:" + me.user.id + ":" + row.id);
              }
              await local.remove("books:" + me.user.id + ":download:" + bookKey(file));
              await local.remove("books:" + me.user.id + ":download:" + bookKey(file)+":meta");
              generation.current++;
              list((old) => old.filter((i) => i.id !== file.id));
              closeFile();
              await usage();
            })
          }
          onMoveTo={(target) => act(async () => { await save({ ...file, data: { ...file.data, parent: target } }); closeFile(); })}
          used={used > limit}
        />
      )}
      {dialog?.kind === "prompt" && <PromptDialog title={dialog.title} initial={dialog.initial} confirmLabel={dialog.confirmLabel} onDone={finishDialog} />}
      {dialog?.kind === "confirm" && <ConfirmDialog message={dialog.message} confirmLabel={dialog.confirmLabel} onDone={finishDialog} />}
      {(() => {
        const shared = items.find((i) => i.id === sharing);
        return shared ? <ShareDialog item={shared} me={me} items={items} onClose={() => setSharing("")} /> : null;
      })()}
    </main>
  );
}

type PaletteCommand = { id: string; label: string; hint?: string; run: () => void };

/** The suite's command palette: search every unlocked item and run quick actions across the six apps. */
function SuitePalette({ items, commands, onOpenItem, onClose }: { items: Item[]; commands: PaletteCommand[]; onOpenItem: (item: Item) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  type Row = { key: string; kind: "item" | "cmd"; label: string; sub: string; run: () => void };
  const rows = useMemo<Row[]>(() => {
    const needle = q.trim().toLowerCase();
    const cmds: Row[] = commands
      .filter((c) => !needle || c.label.toLowerCase().includes(needle) || (c.hint ?? "").toLowerCase().includes(needle))
      .slice(0, needle ? 5 : 20)
      .map((c) => ({ key: "c:" + c.id, kind: "cmd", label: c.label, sub: c.hint ?? "Command", run: c.run }));
    const files: Row[] = [...items]
      .sort((a, b) => (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created))
      .filter((i) => !needle || i.data.name.toLowerCase().includes(needle))
      .slice(0, needle ? 9 : 5)
      .map((i) => ({
        key: "i:" + i.id,
        kind: "item",
        label: i.data.name || "Untitled",
        sub: `${i.data.type === "docs" ? "Docs" : i.data.type === "sheets" ? "Sheets" : i.data.type === "folder" ? "Folder" : appLabel(i.source)} · ${fmtWhen(i.data.updated ?? i.data.created)}`,
        run: () => onOpenItem(i),
      }));
    return needle ? [...files, ...cmds] : [...cmds, ...files];
  }, [q, items, commands, onOpenItem]);
  useEffect(() => {
    setAt(0);
  }, [q]);
  useEffect(() => {
    const el = list.current?.querySelector('[aria-selected="true"]');
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [at]);
  const choose = (row: Row | undefined) => {
    if (!row) return;
    onClose();
    row.run();
  };
  return (
    <div className="palette-overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette-box" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-input-row">
          <span aria-hidden>⌕</span>
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="suite-palette-list"
            aria-label="Search everything or run a command"
            placeholder="Search everything or run a command…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (rows.length) setAt((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(rows[at]);
              }
            }}
          />
          <button type="button" aria-label="Close command palette" onClick={onClose}>
            Esc
          </button>
        </div>
        <div ref={list} id="suite-palette-list" role="listbox" aria-label="Results" className="palette-list">
          {rows.map((r, i) => (
            <div key={r.key}>
              {i === 0 && <div className="palette-group">{r.kind === "item" ? "Files" : "Quick actions"}</div>}
              {i > 0 && rows[i - 1].kind !== r.kind && <div className="palette-group">{r.kind === "item" ? "Files" : "Quick actions"}</div>}
              <button type="button" role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={() => choose(r)} className={i === at ? "on" : ""}>
                <span className="palette-label">{r.kind === "cmd" ? "＋" : "▤"} {r.label}</span>
                <span className="palette-sub">{r.sub}</span>
              </button>
            </div>
          ))}
          {!rows.length && <p className="palette-empty">No matches in your unlocked items.</p>}
        </div>
        <div className="palette-foot">↑↓ move · Enter open · Esc close · searches only unlocked content in this browser</div>
      </div>
    </div>
  );
}

/** One file's preview and actions: a compact toolbar of primary actions, the rest in one contextual menu. */
function FileDialog({
  item,
  items,
  usedIn,
  parents,
  move,
  onToggleMove,
  onClose,
  onShare,
  onSave,
  onRename,
  onDownload,
  onOpenAsCopy,
  onSwitchDoc,
  onTrash,
  onRestore,
  onDeleteForever,
  onMoveTo,
  used,
}: {
  item: Item;
  items: Item[];
  usedIn: Link[];
  parents: (id: string) => Item[];
  move: boolean;
  onToggleMove: () => void;
  onClose: () => void;
  onShare: () => void;
  onSave: (next: Item) => void;
  onRename: () => void;
  onDownload: () => void;
  onOpenAsCopy: () => void;
  onSwitchDoc: (app: "docs" | "sheets", id: string) => void;
  onTrash: () => void;
  onRestore: () => void;
  onDeleteForever: (askFirst: boolean) => void;
  onMoveTo: (target: string) => void;
  used: boolean;
}) {
  const d = item.data;
  const kind = kindOf(item);
  const trash = !!d.driveTrash;
  const isImg = kind === "image";
  const image = useAttachmentImage(isImg && !trash ? item : undefined);
  const [more, setMore] = useState(false);
  const [folderIcon, setFolderIcon] = useState(d.icon ?? "");
  const [folderColor, setFolderColor] = useState(d.color ?? "");
  const canOpenIn = trash ? null : isFile(item) ? workspaceFileType(d.name) : d.type === "docs" || d.type === "sheets" ? d.type : null;
  const appName = canOpenIn === "sheets" ? "Sheets" : canOpenIn === "docs" ? "Docs" : "";
  const docAccent = (() => {
    if (d.type === "docs") return "A48BEA";
    if (d.type === "sheets") return "4DC5B1";
    if (kind === "image") return "72A8E8";
    if (kind === "csv") return "4DC5B1";
    if (kind === "markdown") return "A48BEA";
    if (kind === "pdf") return "E89570";
    if (kind === "audio") return "E6BE58";
    return "b8b3a7";
  })();
  const folderTargets = ["", ...items.filter((i) => i.data.type === "folder" && !i.data.driveTrash && !parents(i.id).some((p) => p.id === item.id)).map((i) => i.id)];
  const primary = !trash && canOpenIn ? (
    <button
      type="button"
      className="solid primary-action"
      onClick={() => {
        if (isFile(item)) onOpenAsCopy();
        else onSwitchDoc(canOpenIn as "docs" | "sheets", item.id);
      }}
    >
      {isFile(item) ? `Open in ${appName}` : `Open ${appName}`}
    </button>
  ) : null;
  return (
    <Modal close={onClose} label={d.name}>
      <div className="file-dialog" style={{ ["--fd-accent" as string]: "#" + docAccent }}>
        <div className="file-dialog-head">
          <span className="fd-glyph">
            <FileGlyph kind={kind} size={26} tile />
          </span>
          <div className="min-w-0">
            <h2>{d.name || "Untitled"}</h2>
            <p className="fd-meta">
              {appLabel(d.type === "docs" || d.type === "sheets" ? d.type : item.source)}
              {usedIn[0] ? (
                <>
                  {" · from "}
                  {usedIn[0].id ? (
                    <button type="button" className="fd-link" onClick={() => void handOffTo(usedIn[0].app as "notes" | "journal" | "tasks" | "docs" | "sheets", `/${usedIn[0].app}/#${usedIn[0].id}`)}>
                      {linkLabel(usedIn[0].name)}
                    </button>
                  ) : (
                    linkLabel(usedIn[0].name)
                  )}
                </>
              ) : null}
              {" · "}
              {fmtWhen(d.updated ?? d.created)}
              {d.size ? ` · ${formatBytes(d.size)}` : ""}
            </p>
          </div>
        </div>
        {trash ? (
          <p className="fd-trash-note">This item is in Trash. Restore it to open, share or move it again.</p>
        ) : (
          <div className="fd-preview">
            <FilePreview item={item} image={isImg ? image : undefined} onDownload={isFile(item) ? onDownload : undefined} onOpenApp={canOpenIn ? () => (isFile(item) ? onOpenAsCopy() : onSwitchDoc(canOpenIn as "docs" | "sheets", item.id)) : undefined} />
          </div>
        )}
        {!trash && isFile(item) && /\.(gdoc|gsheet|doc|xls)$/i.test(d.name) && (
          <p className="preview-note">Export the original as Word (.docx) or Excel (.xlsx) to open an editable copy here.</p>
        )}
        {!trash && usedIn.length > 0 && (
          <div className="fd-usedin">
            <span className="fd-label">Used in</span>
            {usedIn.map((l) => (
              <button key={l.app + l.id} type="button" className="fd-link" onClick={() => void handOffTo(l.app as "notes" | "journal" | "tasks" | "docs" | "sheets", `/${l.app}/#${l.id}`)}>
                {appLabel(l.app)} / {linkLabel(l.name)} →
              </button>
            ))}
          </div>
        )}
        {d.type === "folder" && !trash && (
          <div className="fd-folder-style">
            <div>
              <span className="fd-label">Folder icon</span>
              <div className="fd-swatches">
                <button type="button" aria-label="No icon" aria-pressed={!folderIcon} className={!folderIcon ? "on" : ""} onClick={() => setFolderIcon("")}>
                  none
                </button>
                {PIXEL_ICON_NAMES.map((n) => (
                  <button key={n} type="button" aria-label={n} title={n} aria-pressed={folderIcon === n} className={folderIcon === n ? "on" : ""} onClick={() => setFolderIcon(n)}>
                    <PixelIcon name={n} size={16} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="fd-label">Folder colour</span>
              <div className="fd-swatches">
                <button type="button" aria-label="No colour" aria-pressed={!folderColor} className={!folderColor ? "on" : ""} onClick={() => setFolderColor("")}>
                  none
                </button>
                {FOLDER_COLORS.map((c) => (
                  <button key={c.id} type="button" aria-label={c.label} title={c.label} aria-pressed={folderColor === c.id} className={`fd-color ${folderColor === c.id ? "on" : ""}`} style={{ background: c.id }} onClick={() => setFolderColor(c.id)} />
                ))}
              </div>
            </div>
          </div>
        )}
        {!trash && d.type === "folder" && (
          <div className="fd-toolbar">
            <button type="button" className="solid primary-action" onClick={() => onSave({ ...item, data: { ...d, icon: folderIcon || undefined, color: folderColor || undefined } })}>
              Save folder style
            </button>
          </div>
        )}
        {move && (
          <div className="fd-move-list">
            <span className="fd-label">Move to</span>
            {folderTargets.map((id) => (
              <button type="button" key={id || "root"} className="choice" onClick={() => onMoveTo(id)}>
                My files {id ? "/ " + parents(id).map((p) => p.data.name).join(" / ") : ""}
              </button>
            ))}
          </div>
        )}
        <div className="fd-toolbar">
          {trash ? (
            <>
              <button type="button" className="solid primary-action" onClick={onRestore}>
                Restore
              </button>
              <button type="button" className="danger" onClick={() => onDeleteForever(true)}>
                Delete permanently
              </button>
            </>
          ) : (
            <>
              {primary}
              {bookFormat(item) && <button type="button" onClick={() => void handOffTo("books", "/books/read/" + bookKey(item))}>Open in Books</button>}
              {isFile(item) && (
                <button type="button" onClick={onDownload}>
                  Download
                </button>
              )}
              {(isFile(item) || d.type === "docs" || d.type === "sheets") && (
                <button type="button" onClick={onShare}>
                  Share
                </button>
              )}
              {d.type === "folder" && (
                <button type="button" onClick={() => exportFolder(items, item.id, () => {})}>
                  Export
                </button>
              )}
              <div className="fd-more-wrap">
                <button type="button" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((v) => !v)} className="fd-more-btn">
                  More <span className="dropdown-indicator" aria-hidden>▾</span>
                </button>
                {more && (
                  <div className="doc-menu fd-more" role="menu" aria-label="More actions">
                    <button type="button" role="menuitem" onClick={() => (setMore(false), onRename())}>
                      Rename…
                    </button>
                    {d.type !== "folder" && (
                      <button type="button" role="menuitem" onClick={() => (setMore(false), onToggleMove())}>
                        Move to…
                      </button>
                    )}
                    {isFile(item) && workspaceFileType(d.name) && (
                      <button type="button" role="menuitem" onClick={() => (setMore(false), onOpenAsCopy())}>
                        {workspaceFileType(d.name) === "sheets" ? "Open as a copy in Sheets" : "Open as a copy in Docs"}
                      </button>
                    )}
                    {used && (
                      <button type="button" role="menuitem" className="danger" onClick={() => (setMore(false), onDeleteForever(true))}>
                        Delete permanently (free space)
                      </button>
                    )}
                    <div className="doc-menu-sep" />
                    <button type="button" role="menuitem" className="danger" onClick={() => (setMore(false), onTrash())}>
                      {isFile(item) ? "Delete everywhere…" : "Move to Trash…"}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
