import { AppSwitcher } from "./AppSwitcher";
import type { CSSProperties, MouseEvent } from "react";
const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl";

export type AppId = "notes" | "journal" | "tasks" | "drive" | "docs" | "sheets" | "books" | "code";
export type RailId = "home" | AppId;

/** The seven apps and their accents, shared by the rail and the dashboards. */
export const RAIL_APPS: { id: AppId; name: string; accent: string }[] = [
  { id: "notes", name: "Notes", accent: "#E6BE58" },
  { id: "journal", name: "Journal", accent: "#E89570" },
  { id: "tasks", name: "Tasks", accent: "#69BE89" },
  { id: "drive", name: "Drive", accent: "#72A8E8" },
  { id: "docs", name: "Docs", accent: "#A48BEA" },
  { id: "sheets", name: "Sheets", accent: "#4DC5B1" },
  { id: "books", name: "Books", accent: "#DE8C9F" },
  { id: "code", name: "Code", accent: "#56C2FF" },
];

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
  const go = (e: MouseEvent<HTMLAnchorElement>, target: AppId) => {
    void switchApp(e, target, beforeSwitch);
  };

  return (
    <AppSwitcher><aside className="app-rail" aria-label="Prefill apps">
      <nav className="app-rail-group" aria-label="Workspace">
        <a
          href="/drive/?home=1"
          aria-label="Prefill Home"
          aria-current={current === "home" ? "page" : undefined}
          data-tip="Home"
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

const RAIL_PATHS: Record<RailId | "settings" | "search", string> = {
  home: "M11 3h2v1h-2zM10 4h1v1h-1zM13 4h1v1h-1zM9 5h1v1h-1zM14 5h1v1h-1zM8 6h1v1h-1zM15 6h1v1h-1zM7 7h1v1h-1zM16 7h1v1h-1zM6 8h1v1h-1zM17 8h1v1h-1zM5 9h1v1h-1zM18 9h1v1h-1zM4 10h1v1h-1zM19 10h1v1h-1zM3 11h18v1h-18zM5 12h1v1h-1zM18 12h1v1h-1zM5 13h1v1h-1zM18 13h1v1h-1zM5 14h1v1h-1zM7 14h2v1h-2zM15 14h2v1h-2zM18 14h1v1h-1zM5 15h1v1h-1zM7 15h2v1h-2zM10 15h4v1h-4zM15 15h2v1h-2zM18 15h1v1h-1zM5 16h1v1h-1zM10 16h1v1h-1zM13 16h1v1h-1zM18 16h1v1h-1zM5 17h1v1h-1zM10 17h1v1h-1zM13 17h1v1h-1zM18 17h1v1h-1zM5 18h1v1h-1zM10 18h1v1h-1zM13 18h1v1h-1zM18 18h1v1h-1zM5 19h1v1h-1zM10 19h1v1h-1zM13 19h1v1h-1zM18 19h1v1h-1zM5 20h14v1h-14z",
  notes: "M7 2h2v1h-2zM11 2h2v1h-2zM15 2h2v1h-2zM7 3h2v1h-2zM11 3h2v1h-2zM15 3h2v1h-2zM6 4h12v1h-12zM5 5h1v1h-1zM18 5h1v1h-1zM4 6h1v1h-1zM19 6h1v1h-1zM4 7h1v1h-1zM19 7h1v1h-1zM4 8h1v1h-1zM8 8h9v1h-9zM19 8h1v1h-1zM4 9h1v1h-1zM19 9h1v1h-1zM4 10h1v1h-1zM19 10h1v1h-1zM4 11h1v1h-1zM8 11h7v1h-7zM19 11h1v1h-1zM4 12h1v1h-1zM19 12h1v1h-1zM4 13h1v1h-1zM19 13h1v1h-1zM4 14h1v1h-1zM8 14h9v1h-9zM19 14h1v1h-1zM4 15h1v1h-1zM19 15h1v1h-1zM4 16h1v1h-1zM19 16h1v1h-1zM4 17h1v1h-1zM19 17h1v1h-1zM4 18h1v1h-1zM19 18h1v1h-1zM5 19h1v1h-1zM18 19h1v1h-1zM6 20h12v1h-12z",
  journal: "M8 3h4v1h-4zM13 3h4v1h-4zM7 4h1v1h-1zM12 4h1v1h-1zM17 4h1v1h-1zM6 5h1v1h-1zM12 5h1v1h-1zM18 5h1v1h-1zM5 6h1v1h-1zM12 6h1v1h-1zM19 6h1v1h-1zM4 7h1v1h-1zM12 7h1v1h-1zM20 7h1v1h-1zM4 8h1v1h-1zM6 8h4v1h-4zM12 8h1v1h-1zM15 8h4v1h-4zM20 8h1v1h-1zM4 9h1v1h-1zM12 9h1v1h-1zM20 9h1v1h-1zM4 10h1v1h-1zM12 10h1v1h-1zM20 10h1v1h-1zM4 11h1v1h-1zM6 11h4v1h-4zM12 11h1v1h-1zM15 11h4v1h-4zM20 11h1v1h-1zM4 12h1v1h-1zM12 12h1v1h-1zM20 12h1v1h-1zM4 13h1v1h-1zM12 13h1v1h-1zM20 13h1v1h-1zM4 14h1v1h-1zM6 14h3v1h-3zM12 14h1v1h-1zM16 14h3v1h-3zM20 14h1v1h-1zM4 15h1v1h-1zM12 15h1v1h-1zM20 15h1v1h-1zM4 16h1v1h-1zM12 16h1v1h-1zM20 16h1v1h-1zM4 17h1v1h-1zM12 17h1v1h-1zM20 17h1v1h-1zM4 18h1v1h-1zM12 18h1v1h-1zM20 18h1v1h-1zM4 19h1v1h-1zM12 19h1v1h-1zM20 19h1v1h-1zM5 20h15v1h-15z",
  tasks: "M5 6h14v1h-14zM21 6h1v1h-1zM4 7h1v1h-1zM19 7h2v1h-2zM4 8h1v1h-1zM19 8h1v1h-1zM4 9h1v1h-1zM18 9h2v1h-2zM4 10h1v1h-1zM17 10h1v1h-1zM19 10h1v1h-1zM4 11h1v1h-1zM16 11h1v1h-1zM19 11h1v1h-1zM4 12h1v1h-1zM7 12h1v1h-1zM15 12h1v1h-1zM19 12h1v1h-1zM4 13h1v1h-1zM8 13h1v1h-1zM14 13h1v1h-1zM19 13h1v1h-1zM4 14h1v1h-1zM9 14h1v1h-1zM13 14h1v1h-1zM19 14h1v1h-1zM4 15h1v1h-1zM10 15h1v1h-1zM12 15h1v1h-1zM19 15h1v1h-1zM4 16h1v1h-1zM11 16h1v1h-1zM19 16h1v1h-1zM4 17h1v1h-1zM19 17h1v1h-1zM4 18h1v1h-1zM19 18h1v1h-1zM4 19h1v1h-1zM19 19h1v1h-1zM5 20h14v1h-14z",
  drive: "M3 5h6v1h-6zM2 6h1v1h-1zM9 6h1v1h-1zM2 7h1v1h-1zM10 7h11v1h-11zM2 8h1v1h-1zM21 8h1v1h-1zM2 9h1v1h-1zM21 9h1v1h-1zM2 10h1v1h-1zM21 10h1v1h-1zM2 11h1v1h-1zM21 11h1v1h-1zM2 12h1v1h-1zM21 12h1v1h-1zM2 13h1v1h-1zM21 13h1v1h-1zM2 14h1v1h-1zM21 14h1v1h-1zM2 15h1v1h-1zM21 15h1v1h-1zM2 16h1v1h-1zM21 16h1v1h-1zM2 17h1v1h-1zM21 17h1v1h-1zM2 18h1v1h-1zM21 18h1v1h-1zM2 19h1v1h-1zM21 19h1v1h-1zM3 20h18v1h-18z",
  docs: "M5 3h10v1h-10zM4 4h1v1h-1zM15 4h1v1h-1zM4 5h1v1h-1zM15 5h2v1h-2zM4 6h1v1h-1zM15 6h1v1h-1zM17 6h1v1h-1zM4 7h1v1h-1zM15 7h5v1h-5zM4 8h1v1h-1zM19 8h1v1h-1zM4 9h1v1h-1zM19 9h1v1h-1zM4 10h1v1h-1zM7 10h10v1h-10zM19 10h1v1h-1zM4 11h1v1h-1zM19 11h1v1h-1zM4 12h1v1h-1zM19 12h1v1h-1zM4 13h1v1h-1zM7 13h7v1h-7zM19 13h1v1h-1zM4 14h1v1h-1zM19 14h1v1h-1zM4 15h1v1h-1zM19 15h1v1h-1zM4 16h1v1h-1zM7 16h9v1h-9zM19 16h1v1h-1zM4 17h1v1h-1zM19 17h1v1h-1zM4 18h1v1h-1zM19 18h1v1h-1zM4 19h1v1h-1zM18 19h1v1h-1zM5 20h13v1h-13z",
  books: "M2 5h8v1H4v11h6v1H2zM14 5h8v13h-8v-1h6V6h-6zM10 6h4v1h-1v12h-2V7h-1zM6 9h3v1H6zM15 9h3v1h-3z",
  sheets: "M4 4h17v1h-17zM3 5h1v1h-1zM9 5h1v1h-1zM15 5h1v1h-1zM21 5h1v1h-1zM3 6h1v1h-1zM5 6h3v1h-3zM9 6h1v1h-1zM11 6h3v1h-3zM15 6h1v1h-1zM17 6h3v1h-3zM21 6h1v1h-1zM3 7h1v1h-1zM5 7h3v1h-3zM9 7h1v1h-1zM11 7h3v1h-3zM15 7h1v1h-1zM17 7h3v1h-3zM21 7h1v1h-1zM3 8h1v1h-1zM9 8h1v1h-1zM15 8h1v1h-1zM21 8h1v1h-1zM3 9h19v1h-19zM3 10h1v1h-1zM9 10h1v1h-1zM15 10h1v1h-1zM21 10h1v1h-1zM3 11h1v1h-1zM9 11h1v1h-1zM15 11h1v1h-1zM21 11h1v1h-1zM3 12h1v1h-1zM9 12h1v1h-1zM15 12h1v1h-1zM21 12h1v1h-1zM3 13h1v1h-1zM9 13h1v1h-1zM15 13h1v1h-1zM21 13h1v1h-1zM3 14h19v1h-19zM3 15h1v1h-1zM9 15h1v1h-1zM15 15h1v1h-1zM21 15h1v1h-1zM3 16h1v1h-1zM9 16h1v1h-1zM15 16h1v1h-1zM21 16h1v1h-1zM3 17h1v1h-1zM9 17h1v1h-1zM15 17h1v1h-1zM21 17h1v1h-1zM4 19h17v1h-17z",
  code: "M3 5h18v1H3zM2 6h1v12H2zM21 6h1v12h-1zM3 18h18v1H3zM6 9h2v1H6zM8 10h2v1H8zM10 11h2v2h-2zM8 13h2v1H8zM6 14h2v1H6zM13 14h5v1h-5z",
  settings: "M11 2h2v1h-2zM11 3h2v1h-2zM11 4h2v1h-2zM5 5h2v1h-2zM11 5h2v1h-2zM17 5h2v1h-2zM5 6h2v1h-2zM11 6h2v1h-2zM17 6h2v1h-2zM9 7h2v1h-2zM13 7h2v1h-2zM8 8h1v1h-1zM15 8h1v1h-1zM7 9h1v1h-1zM16 9h1v1h-1zM7 10h1v1h-1zM16 10h1v1h-1zM2 11h5v1h-5zM17 11h5v1h-5zM2 12h5v1h-5zM17 12h5v1h-5zM7 13h1v1h-1zM16 13h1v1h-1zM7 14h1v1h-1zM16 14h1v1h-1zM8 15h1v1h-1zM15 15h1v1h-1zM9 16h2v1h-2zM13 16h2v1h-2zM5 17h2v1h-2zM11 17h2v1h-2zM17 17h2v1h-2zM5 18h2v1h-2zM11 18h2v1h-2zM17 18h2v1h-2zM11 19h2v1h-2zM11 20h2v1h-2zM11 21h2v1h-2z",
  search: "M8 5h5v1h-5zM7 6h2v1h-2zM12 6h2v1h-2zM6 7h2v1h-2zM13 7h2v1h-2zM5 8h2v1h-2zM14 8h2v1h-2zM5 9h1v1h-1zM15 9h1v1h-1zM5 10h1v1h-1zM15 10h1v1h-1zM5 11h1v1h-1zM15 11h1v1h-1zM5 12h2v1h-2zM14 12h2v1h-2zM6 13h2v1h-2zM13 13h2v1h-2zM7 14h2v1h-2zM12 14h3v1h-3zM8 15h5v1h-5zM15 15h1v1h-1zM16 16h1v1h-1zM17 17h1v1h-1zM18 18h1v1h-1zM19 19h1v1h-1zM20 20h1v1h-1z",
};

/** Slim 24px pixel glyphs for the rail: the six products, Home, Search and Settings. */
export function RailGlyph({ id, size = 24 }: { id: RailId | "settings" | "search"; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" shapeRendering="crispEdges" aria-hidden="true" fill="currentColor">
      <path d={RAIL_PATHS[id]} />
    </svg>
  );
}
