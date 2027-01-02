import { AppMenuButton } from "../AppRail";

import { Icon } from "../icons";

import { Logo } from "../ui";

import { modKey } from "../platform";
import { ColorPicker, IconPicker } from "./PageBits";
import { ROOT, IconBtn } from "./sidebar-tools";
import type { useSidebarController } from "./useSidebarController";

export function SidebarView({ c }: { c: ReturnType<typeof useSidebarController> }) {
  const {
    library,
    search,
    notes,
    onCollapse,
    onSettings,
    over,
    iconFor,
    setIconFor,
    colorFor,
    setColorFor,
    previews,
    setPreviews,
    cm,
    showMenu,
    startCreate,
    dragOver,
    drop,
    rootMenu,
    renderChildren,
    empty,
  } = c;
  return (
    <aside className="flex min-h-0 flex-1 flex-col bg-side">
      <div className="notes-sidebar-header @container flex shrink-0 items-center justify-between gap-2 border-b border-hair pr-2 pl-4">
        <span className="flex min-w-0 items-center gap-2">
          <AppMenuButton />
          <Logo />
        </span>
        <span className="flex shrink-0">
          <span className="contents max-md:hidden"><IconBtn icon="sidebar" label="Hide the sidebar (Alt B)" onClick={onCollapse} /></span>
        </span>
      </div>
        <nav
          aria-label="Pages and folders"
          onContextMenu={(e) => showMenu(e, rootMenu)}
          onDragOver={(e) => dragOver(e, null)}
          onDrop={(e) => drop(e, null)}
          className={`min-h-0 flex-1 overflow-y-auto px-1 pb-2 ${over === ROOT ? "bg-hair/40 outline-2 -outline-offset-2 outline-ink outline-dashed" : ""}`}
        >
          <div className="space-y-1 border-b border-hair px-2 py-3 text-[13px]">
            <div className="mb-2 flex gap-2">
              <button onClick={search} className="action flex-1 justify-between bg-paper px-2.5">
                <span className="flex items-center gap-2">
                  <Icon name="search" />
                  Search notes
                </span>
                <span className="font-mono text-[10.5px] text-muted max-sm:hidden">{modKey} K</span>
              </button>
              <button className="action primary" onClick={() => library("New")}>
                + New
              </button>
            </div>
            {(["Starred", "Recently opened", "Trash"] as const).map((name) => (
              <button key={name} onClick={() => library(name)} className="suite-nav-item flex min-h-8 w-full items-center gap-2 px-2 text-left pointer-coarse:min-h-10">
                <span aria-hidden className="flex w-4 justify-center">
                  {name === "Starred" ? "☆" : <Icon name={name === "Trash" ? "trash" : "undo"} />}
                </span>
                {name}
                {name === "Trash" && notes.trash.length > 0 && <span className="ml-auto text-muted">{notes.trash.length}</span>}
              </button>
            ))}
          </div>
          <div className="mb-1 mt-4 flex items-center justify-between gap-2 px-2">
            <h2 className="text-xs text-muted">Pages and folders</h2>
            <button
              type="button"
              aria-pressed={previews}
              title="Show a first-line preview under each page"
              onClick={() => setPreviews(!previews)}
              className={`hidden h-6 items-center gap-1 px-1.5 font-mono text-[10.5px] md:inline-flex ${previews ? "text-ink" : "text-muted hover:text-ink"}`}
            >
              <span aria-hidden className={`inline-block size-2 border border-ink ${previews ? "bg-[var(--brand)]" : ""}`} />
              Previews
            </button>
          </div>
          <ul aria-label="Pages and folders">
            {renderChildren(null, 0)}
          </ul>
          {empty && (
            <div className="mx-3 mt-4 border border-dashed border-hair px-4 py-4 text-center text-muted">
              <p className="text-[13px] font-medium text-ink">No pages yet</p>
              <button className="action primary mt-3 min-h-9 w-full justify-center" onClick={() => library("New")}>
                Create your first note
              </button>
              <button
                onClick={() => startCreate(null, "folder")}
                className="mt-2 text-[12.5px] text-muted underline decoration-hair decoration-2 underline-offset-4 hover:text-ink hover:decoration-ink"
                aria-label="New folder"
              >
                New folder
              </button>
            </div>
          )}
        </nav>
      {onSettings && (
        <button type="button" onClick={onSettings} className="suite-settings-entry">
          <Icon name="settings" />
          Settings
        </button>
      )}
      {iconFor && (
        <IconPicker
          current={iconFor.data.icon}
          onClose={() => setIconFor(null)}
          onPick={(icon) => {
            notes.editPage(iconFor.id, { icon });
            setIconFor(null);
          }}
        />
      )}
      {colorFor && (
        <ColorPicker
          current={colorFor.data.color}
          onClose={() => setColorFor(null)}
          onPick={(color) => {
            notes.colorNotebook(colorFor.id, color);
            setColorFor(null);
          }}
        />
      )}
      {cm.menu}
    </aside>
  );
}
