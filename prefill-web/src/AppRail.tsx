import { useLayoutEffect, useRef } from "react";
import { AppSwitcher } from "./AppSwitcher";
import { PRODUCT_ART } from "./product-art.mjs";
import { prefetchProduct } from "./spa";
import type { CSSProperties, MouseEvent } from "react";
const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl";

export type AppId = "notes" | "journal" | "tasks" | "drive" | "docs" | "sheets" | "books" | "code";
export type RailId = "home" | AppId;

/** The seven apps and their accents, shared by the rail and the dashboards. */
export const RAIL_APPS: { id: AppId; name: string; accent: string }[] = [
  { id: "notes", name: "Notes", accent: PRODUCT_ART.notes.color },
  { id: "journal", name: "Journal", accent: PRODUCT_ART.journal.color },
  { id: "tasks", name: "Tasks", accent: PRODUCT_ART.tasks.color },
  { id: "drive", name: "Drive", accent: PRODUCT_ART.drive.color },
  { id: "docs", name: "Docs", accent: PRODUCT_ART.docs.color },
  { id: "sheets", name: "Sheets", accent: PRODUCT_ART.sheets.color },
  { id: "books", name: "Books", accent: PRODUCT_ART.books.color },
  { id: "code", name: "Code", accent: PRODUCT_ART.code.color },
];

// Products remount the rail when switching routes. Keep only the last active position.
let previousTile: { id: RailId; top: number } | undefined;

/** The permanent, icon-only app rail at the left edge (the same place in every product). */
export function AppRail({
  current,
  switchApp,
  beforeSwitch,
  onSearch,
  onSettings,
  onAccount,
  accountInitial,
  accountLabel,
}: {
  current: RailId;
  switchApp: (e: MouseEvent<HTMLAnchorElement>, target: AppId, beforeSwitch?: () => Promise<void>) => Promise<void>;
  /** Flush unsaved work before the key is handed to the next app. */
  beforeSwitch?: () => Promise<void>;
  onSearch?: () => void;
  onSettings?: () => void;
  onAccount?: () => void;
  accountInitial?: string;
  accountLabel?: string;
}) {
  const group = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const tile = group.current?.querySelector<HTMLElement>(".is-active .app-rail-tile");
    if (!tile || !tile.offsetWidth) return;
    const top = tile.getBoundingClientRect().top;
    const from = previousTile;
    previousTile = { id: current, top };
    if (from && from.id !== current && document.documentElement.dataset.motion === "full") {
      tile.animate?.([{ translate: `0 ${from.top - top}px` }, { translate: "0 0" }],
        { duration: 230, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }, [current]);

  const go = (e: MouseEvent<HTMLAnchorElement>, target: AppId) => {
    void switchApp(e, target, beforeSwitch);
  };

  return (
    <AppSwitcher><aside className="app-rail" aria-label="Prefill apps">
      <nav ref={group} className="app-rail-group" aria-label="Workspace">
        <a
          href="/drive/?home=1"
          aria-label="Prefill Home"
          aria-current={current === "home" ? "page" : undefined}
          data-tip="Home"
          onMouseEnter={() => prefetchProduct("drive")}
          onFocus={() => prefetchProduct("drive")}
          onClick={(e) => (current === "home" ? e.preventDefault() : go(e, "drive"))}
          className={`app-rail-item app-rail-home${current === "home" ? " is-active" : ""}`}
        >
          <span className="app-rail-tile" aria-hidden="true"><span className="app-rail-fill" /></span>
          <RailGlyph id="home" />
        </a>
        <span className="app-rail-rule" aria-hidden />
        {RAIL_APPS.map((a) => {
          const active = current === a.id;
          return (
            <a
              key={a.id}
              href={`/${a.id}/`}
              aria-label={a.name}
              aria-current={active ? "page" : undefined}
              data-tip={a.name}
              style={{ "--rail-accent": a.accent } as CSSProperties}
              onMouseEnter={() => { if (!active) prefetchProduct(a.id); }}
              onFocus={() => { if (!active) prefetchProduct(a.id); }}
              onClick={(e) => (active ? e.preventDefault() : go(e, a.id))}
              className={`app-rail-item${active ? " is-active" : ""}`}
            >
              <span className="app-rail-tile" aria-hidden="true"><span className="app-rail-fill" /></span>
              <RailGlyph id={a.id} />
            </a>
          );
        })}
      </nav>

      <span className="app-rail-fill" />

      {(onSearch || onSettings || onAccount) && (
        <div className="app-rail-utils" role="group" aria-label="Tools">
          {onSearch && (
            <button type="button" className="app-rail-item app-rail-util" aria-label="Search" data-tip={`Search · ${modKey} K`} onClick={onSearch}>
              <RailGlyph id="search" />
            </button>
          )}
          {onSettings && (
            <button type="button" className="app-rail-item app-rail-util" aria-label="Settings" data-tip="Settings" onClick={onSettings}>
              <RailGlyph id="settings" />
            </button>
          )}
          {onAccount && (
            <button
              type="button"
              className="app-rail-item app-rail-util app-rail-avatar"
              aria-label={accountLabel ? `Account · ${accountLabel}` : "Account & security"}
              data-tip={accountLabel ? `${accountLabel} · account & security` : "Account & security"}
              onClick={onAccount}
            >
              <span aria-hidden="true">{(accountInitial || "P").slice(0, 1).toUpperCase()}</span>
            </button>
          )}
        </div>
      )}
    </aside></AppSwitcher>
  );
}

/** Shared product artwork, with compact utility symbols for the rail. */
export function RailGlyph({ id, size = 24 }: { id: RailId | "settings" | "search"; size?: number }) {
  const art = id === "settings" || id === "search" ? undefined : PRODUCT_ART[id];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {art ? <><path d={art.main} /><path d={art.detail} /></> :
        id === "search" ? <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></> :
        <><path d="m9 3-.7 2.6-2.2 1.3-2.5-.7-2 3.5 1.8 1.9v2.6l-1.8 1.9 2 3.5 2.5-.7 2.2 1.3L9 23h4l.7-2.8 2.2-1.3 2.5.7 2-3.5-1.8-1.9v-2.6l1.8-1.9-2-3.5-2.5.7-2.2-1.3L13 3z" transform="translate(1 0) scale(.92)" /><circle cx="11" cy="12" r="3" /></>}
    </svg>
  );
}
