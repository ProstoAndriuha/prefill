import { pageRow, folderRow, pulseAfterMove, pulseReadingElement } from "../reading-motion";
import { AppMenuButton } from "../AppRail";
import type {LibraryView} from "./Library";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { useContextMenu, type MenuItem } from "../ContextMenu";
import { Icon, type IconName } from "../icons";
import { TYPE_FOLDER, TYPE_PAGE, dragHas } from "../notes/dnd";
import type { useNotes } from "../notes/store";
import { isCanvas } from "../notes/page";
import { canMoveFolder, childFolders, childPages, pathOf, subtree, type Folder } from "../notes/tree";
import type { Entry, Page } from "../notes/types";
import { BASE } from "../base";
import { Logo } from "../ui";
import { usePhone } from "../device";
import { modKey } from "../platform";
import { ColorPicker, DrawingThumb, IconPicker, PageGlyph, excerptOf, whenLabel } from "./PageBits";

type Notes = ReturnType<typeof useNotes>;
type Creating = { parent: string | null; kind: "page" | "canvas" | "folder" };
type Drag = { kind: "page" | "folder"; id: string };
const ROOT = "\u0000root";


const INDENT = 14;
const pad = (depth: number) => ({ paddingLeft: 8 + depth * INDENT });

const quiet = "text-muted hover:text-ink";

/** Small icon-only button used for row actions. */
function IconBtn({ icon, label, onClick }: { icon: IconName; label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      className={`grid size-8 place-items-center hover:bg-hair pointer-coarse:size-10 ${quiet}`}
    >
      <Icon name={icon} />
    </button>
  );
}

/** The box that appears in the tree to name something new, or to rename it. Enter saves, Esc cancels. */
function InlineInput({ icon, depth, initial = "", label, onSubmit, onCancel }: { icon: IconName; depth: number; initial?: string; label: string; onSubmit: (name: string) => void; onCancel: () => void }) {
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    if (name === null) onCancel();
    else onSubmit(name);
  };
  return (
    <li>
      <div style={pad(depth)} className="flex h-8 pointer-coarse:h-10 items-center gap-2 pr-2">
        <Icon name={icon} />
        <input
          autoFocus
          aria-label={label}
          placeholder={label}
          defaultValue={initial}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Enter") finish(e.currentTarget.value);
            else if (e.key === "Escape") finish(null);
          }}
          onBlur={(e) => finish(e.currentTarget.value)}
          className="h-6 min-w-0 flex-1 border border-ink bg-paper px-1.5 text-[13px] outline-none placeholder:text-muted"
        />
        <span className="hidden font-mono text-[10.5px] text-muted pointer-coarse:hidden">
          <span className="kbd">Enter</span> save · <span className="kbd">Esc</span> cancel
        </span>
      </div>
    </li>
  );
}

export function Sidebar({
  library, search,
  notes,
  activeId,
  onOpen,
  onOpenSide,
  onExportPage,
  reveal,
  onCollapse,
  newFolder = 0,
  onDropFiles,
  onSettings,
}: {
  library:(view:LibraryView)=>void; search:()=>void;
  notes: Notes;
  /** Open the settings screen from the button at the bottom. */
  onSettings?: () => void;
  activeId: string | null;
  onOpen: (id: string) => void;
  onOpenSide: (id: string) => void;
  onExportPage: (p: Entry<Page>) => void;
  /** Ask to show a page in the tree: open its folders and scroll to it. */
  reveal: { id: string; n: number } | null;
  onCollapse: () => void;
  /** Bumped by the command palette to start a new folder. */
  newFolder?: number;
  /** Files dropped from the desktop onto the tree: made into pages (in a folder, or at the top). */
  onDropFiles?: (files: File[], folder: string | null) => void;
}) {
  const folders = notes.notebooks;
  const pages = notes.pages;
  const phone = usePhone();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState<Creating | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [iconFor, setIconFor] = useState<Entry<Page> | null>(null);
  const [colorFor, setColorFor] = useState<Folder | null>(null);
  const [previews, setPreviewsState] = useState(() => {
    try {
      return localStorage.getItem("prefill-notes-sidebar-previews") !== "0";
    } catch {
      return true;
    }
  });
  const setPreviews = (on: boolean) => {
    setPreviewsState(on);
    try {
      localStorage.setItem("prefill-notes-sidebar-previews", on ? "1" : "0");
    } catch {
      /* private mode */
    }
  };
  const cm = useContextMenu();
  const menuAt = useRef({ x: 0, y: 0 });
  const showMenu = (e: React.MouseEvent, items: MenuItem[]) => {
    menuAt.current = { x: e.clientX, y: e.clientY };
    cm.show(e, items);
  };
  /** Folders something can move into, as a menu: the touch-screen stand-in for dragging. */
  const moveMenu = (what: { kind: "page"; p: Entry<Page> } | { kind: "folder"; f: Folder }) => {
    const here = what.kind === "page" ? (folders.some((f) => f.id === what.p.data.notebook) ? what.p.data.notebook : null) : (what.f.data.parent && folders.some((x) => x.id === what.f.data.parent) ? what.f.data.parent : null);
    const ok = (target: string | null) => target !== here && (what.kind === "page" || canMoveFolder(folders, what.f.id, target));
    const go = (target: string | null) => {
      pulseAfterMove(what.kind === "page" ? pageRow(what.p.id) : folderRow(what.f.id), "move");
      if (what.kind === "page") notes.editPage(what.p.id, { notebook: target ?? "" });
      else notes.moveNotebook(what.f.id, target);
      if (target) expand(target);
    };
    const named = folders
      .map((f) => ({ f, path: pathOf(folders, f.id).map((x) => x.data.name).join(" / ") }))
      .sort((a, b) => a.path.localeCompare(b.path));
    cm.at(menuAt.current.x, menuAt.current.y, [
      { label: "Top level", icon: "file", disabled: !ok(null), onSelect: () => go(null) },
      "sep",
      ...named.map(({ f, path }): MenuItem => ({ label: path, icon: "folder", disabled: !ok(f.id), onSelect: () => go(f.id) })),
    ]);
  };

  const expand = (id: string) => setOpen((o) => (o.has(id) ? o : new Set(o).add(id)));
  const toggle = (id: string) =>
    setOpen((o) => {
      const next = new Set(o);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  useEffect(() => {
    const p = reveal && pages.find((x) => x.id === reveal.id);
    if (!reveal || !p) return;
    setOpen((o) => new Set([...o, ...pathOf(folders, p.data.notebook).map((f) => f.id)]));
    const go = () => document.querySelector(`[data-page-id="${CSS.escape(reveal.id)}"]`)?.scrollIntoView({ block: "nearest" });
    requestAnimationFrame(() => requestAnimationFrame(go));
  }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (newFolder) startCreate(null, "folder");
  }, [newFolder]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── actions

  function startCreate(parent: string | null, kind: Creating["kind"]) {
    if (parent) expand(parent);
    setRenaming(null);
    setCreating({ parent, kind });
  }

  function commitCreate(name: string) {
    const c = creating;
    setCreating(null);
    const title = name.trim();
    if (!c || !title) return;
    if (c.kind === "folder") expand(notes.createNotebook(title, c.parent));
    else if (c.kind === "canvas") onOpen(notes.createCanvas(c.parent ?? "", title));
    else onOpen(notes.createPage(c.parent ?? "", title));
  }

  async function removeFolder(f: Folder) {
    const { folderIds, pageIds } = subtree(folders, pages, f.id);
    library({ kind: "trash", name: f.data.name, ids: [...pageIds, ...folderIds.reverse()] });
  }

  function removePage(p: Entry<Page>) {
    library({ kind: "trash", name: p.data.title || "Untitled", ids: [p.id] });
  }

  // ── drag and drop: pages and folders move into folders (or back to the top level)

  const containerOf = (d: Drag): string | null => {
    if (d.kind === "page") {
      const p = pages.find((x) => x.id === d.id);
      return p && folders.some((f) => f.id === p.data.notebook) ? p.data.notebook : null;
    }
    const f = folders.find((x) => x.id === d.id);
    return f?.data.parent && folders.some((x) => x.id === f.data.parent) ? f.data.parent : null;
  };

  function canDrop(target: string | null): boolean {
    if (!drag) return false;
    if (containerOf(drag) === target) return false; // already there
    return drag.kind === "page" || canMoveFolder(folders, drag.id, target);
  }

  function dragStart(e: DragEvent, kind: Drag["kind"], id: string, label: string) {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(kind === "page" ? TYPE_PAGE : TYPE_FOLDER, id);
    e.dataTransfer.setData("text/plain", label); // some browsers refuse to start a drag with no plain text
    setDrag({ kind, id });
  }

  const dragEnd = () => {
    setDrag(null);
    setOver(null);
  };

  function dragOver(e: DragEvent, target: string | null) {
    if (dragHas(e, "Files")) {
      e.stopPropagation();
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setOver(target ?? ROOT);
      return;
    }
    if (!dragHas(e, TYPE_PAGE, TYPE_FOLDER)) return;
    e.stopPropagation();
    if (!canDrop(target)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setOver(target ?? ROOT);
  }

  function drop(e: DragEvent, target: string | null) {
    if (dragHas(e, "Files")) {
      e.preventDefault();
      e.stopPropagation();
      setOver(null);
      onDropFiles?.(Array.from(e.dataTransfer.files), target);
      return;
    }
    if (!dragHas(e, TYPE_PAGE, TYPE_FOLDER)) return;
    e.preventDefault();
    e.stopPropagation();
    if (drag && canDrop(target)) {
      pulseAfterMove(drag.kind === "page" ? pageRow(drag.id) : folderRow(drag.id), "move");
      if (drag.kind === "page") notes.editPage(drag.id, { notebook: target ?? "" });
      else notes.moveNotebook(drag.id, target);
      if (target) expand(target);
    }
    dragEnd();
  }

  // ── menus

  const pageMenu = (p: Entry<Page>): MenuItem[] => [
    { label: "Open", icon: "file", onSelect: () => onOpen(p.id) },
    { label: p.data.starred ? "Remove from starred" : "Star page", onSelect: () => { pulseReadingElement(pageRow(p.id), "star"); notes.star(p.id); } },
    { label: "Change icon…", icon: "palette", onSelect: () => setIconFor(p) },
    { label: "Copy page link", icon: "copy", onSelect: () => void navigator.clipboard.writeText(location.origin + BASE + "#" + p.id) },
    { label: "Open to the side", icon: "split-right", hint: "Ctrl \\", onSelect: () => onOpenSide(p.id) },
    "sep",
    { label: "Rename", icon: "edit", hint: "F2", onSelect: () => setRenaming(p.id) },
    {
      label: "Duplicate",
      icon: "copy",
      onSelect: () => {
        const id = notes.duplicatePage(p.id);
        if (id) { pulseAfterMove(pageRow(id), "duplicate"); onOpen(id); }
      },
    },
    { label: "Move to…", icon: "folder", disabled: folders.length === 0, onSelect: () => moveMenu({ kind: "page", p }) },
    { label: isCanvas(p.data) ? "Export as SVG" : "Export as markdown", icon: "download", onSelect: () => onExportPage(p) },
    "sep",
    { label: "Move to trash", icon: "trash", hint: "Del", onSelect: () => void removePage(p) },
  ];

  const folderMenu = (f: Folder): MenuItem[] => [
    { label: "New page", icon: "file-plus", onSelect: () => startCreate(f.id, "page") },
    { label: "New drawing", icon: "canvas", onSelect: () => startCreate(f.id, "canvas") },
    { label: "New folder", icon: "folder-plus", onSelect: () => startCreate(f.id, "folder") },
    "sep",
    { label: "Rename", icon: "edit", hint: "F2", onSelect: () => setRenaming(f.id) },
    { label: "Folder colour…", icon: "palette", onSelect: () => setColorFor(f) },
    { label: "Move to…", icon: "folder", onSelect: () => moveMenu({ kind: "folder", f }) },
    "sep",
    { label: "Move to trash", icon: "trash", hint: "Del", onSelect: () => void removeFolder(f) },
  ];

  const rootMenu: MenuItem[] = [
    { label: "New page", icon: "file-plus", onSelect: () => startCreate(null, "page") },
    { label: "New drawing", icon: "canvas", onSelect: () => startCreate(null, "canvas") },
    { label: "New folder", icon: "folder-plus", onSelect: () => startCreate(null, "folder") },
  ];

  /** Move focus to the next or previous visible row of the tree. */
  const moveRow = (e: KeyboardEvent, delta: number | "first" | "last") => {
    const rows = [...(e.currentTarget.closest('nav[aria-label="Pages and folders"]')?.querySelectorAll<HTMLElement>("[data-tree-row]") ?? [])];
    const i = rows.indexOf(e.currentTarget as HTMLElement);
    const to = delta === "first" ? 0 : delta === "last" ? rows.length - 1 : i + delta;
    rows[Math.max(0, Math.min(rows.length - 1, to))]?.focus();
  };

  const rowKeys = (rename: () => void, remove: () => void, menu: (x: number, y: number) => void, folder?: { id: string; open: boolean }) => (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      moveRow(e, e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "Home" ? "first" : "last");
    } else if (folder && e.key === "ArrowRight") {
      e.preventDefault();
      if (!folder.open) expand(folder.id);
      else moveRow(e, 1);
    } else if (folder && e.key === "ArrowLeft" && folder.open) {
      e.preventDefault();
      toggle(folder.id);
    } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      menu(r.left + 24, r.bottom);
    } else if (e.key === "F2") {
      e.preventDefault();
      rename();
    } else if (e.key === "Delete" || (e.key === "Backspace" && e.metaKey)) {
      e.preventDefault();
      remove();
    }
  };

  // ── rendering

  function renderPage(p: Entry<Page>, depth: number, container: string | null) {
    if (renaming === p.id) {
      return (
        <InlineInput
          key={p.id}
          icon={isCanvas(p.data) ? "canvas" : "file"}
          depth={depth}
          label="Page name"
          initial={p.data.title}
          onSubmit={(name) => {
            setRenaming(null);
            if (name.trim()) notes.editPage(p.id, { title: name.trim() });
          }}
          onCancel={() => setRenaming(null)}
        />
      );
    }
    const active = p.id === activeId;
    const title = p.data.title || <span className={active ? "opacity-60" : "text-muted"}>Untitled</span>;
    if (phone) {
      // Phones get a card view: room for a preview, a drawing thumbnail and the last-edited date.
      const excerpt = excerptOf(p.data, 120);
      return (
        <li key={p.id} className="relative px-2 py-1">
          <button
            data-tree-row
            data-page-id={p.id}
            aria-current={active ? "page" : undefined}
            onClick={() => onOpen(p.id)}
            onContextMenu={(e) => showMenu(e, pageMenu(p))}
            className={`mobile-page-card w-full !pr-12 text-left ${active ? "border-ink shadow-[3px_3px_0_var(--brand)]" : ""}`}
          >
            <span className="mpc-top">
              <PageGlyph page={p.data} size={16} />
              <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium">{title}</span>
              <span className="shrink-0 font-mono text-[10.5px] text-muted">{whenLabel(p.data.updated)}</span>
            </span>
            {isCanvas(p.data) ? (
              <span className="mpc-thumb">
                <DrawingThumb page={p.data} images={notes.images} />
              </span>
            ) : (
              excerpt && <span className="mpc-excerpt">{excerpt}</span>
            )}
          </button>
          <button
            className="absolute right-2 top-2 grid size-9 place-items-center text-xs text-muted"
            aria-label={"Options for " + (p.data.title || "Untitled")}
            onClick={(e) => showMenu(e, pageMenu(p))}
          >
            •••
          </button>
        </li>
      );
    }
    const excerpt = previews ? excerptOf(p.data, 64) : "";
    return (
      <li key={p.id} className="side-page flex">
        <button
          data-tree-row
          data-page-id={p.id}
          draggable
          onDragStart={(e) => dragStart(e, "page", p.id, p.data.title || "Untitled")}
          onDragEnd={dragEnd}
          onDragOver={(e) => dragOver(e, container)}
          onDrop={(e) => drop(e, container)}
          aria-current={active ? "page" : undefined}
          onClick={() => onOpen(p.id)}
          onContextMenu={(e) => showMenu(e, pageMenu(p))}
          onKeyDown={rowKeys(
            () => setRenaming(p.id),
            () => void removePage(p),
            (x, y) => ((menuAt.current = { x, y }), cm.at(x, y, pageMenu(p))),
          )}
          style={pad(depth)}
          className={`suite-nav-item flex min-h-8 pointer-coarse:min-h-10 pointer-coarse:text-[15px] min-w-0 flex-1 cursor-grab items-center gap-2 py-1 pr-2 text-left text-[13.5px] active:cursor-grabbing ${drag?.id === p.id ? "opacity-40" : ""} ${active ? "" : "hover:bg-hair/50"}`}
        >
          <PageGlyph page={p.data} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{title}</span>
            {excerpt && <span className="sidebar-preview">{excerpt}</span>}
          </span>
        </button>
        <button
          className="flex w-8 shrink-0 items-center justify-center text-xs pointer-coarse:w-11"
          aria-label={"Options for " + (p.data.title || "Untitled")}
          onClick={(e) => showMenu(e, pageMenu(p))}
        >
          •••
        </button>
      </li>
    );
  }

  function renderFolder(f: Folder, depth: number) {
    if (renaming === f.id) {
      return (
        <InlineInput
          key={f.id}
          icon="folder"
          depth={depth}
          label="Folder name"
          initial={f.data.name}
          onSubmit={(name) => {
            setRenaming(null);
            if (name.trim()) notes.renameNotebook(f.id, name.trim());
          }}
          onCancel={() => setRenaming(null)}
        />
      );
    }
    const isOpen = open.has(f.id);
    return (
      <li key={f.id} data-folder-id={f.id} className={over === f.id ? "bg-hair/60 outline-2 -outline-offset-2 outline-ink outline-dashed" : ""}>
        <div
          className={`group flex items-center hover:bg-hair/50 ${drag?.id === f.id ? "opacity-40" : ""}`}
          onDragOver={(e) => dragOver(e, f.id)}
          onDrop={(e) => drop(e, f.id)}
        >
          <button
            data-tree-row
            aria-expanded={isOpen}
            draggable
            onDragStart={(e) => dragStart(e, "folder", f.id, f.data.name)}
            onDragEnd={dragEnd}
            onClick={() => toggle(f.id)}
            onContextMenu={(e) => showMenu(e, folderMenu(f))}
            onKeyDown={rowKeys(() => setRenaming(f.id), () => void removeFolder(f), (x, y) => ((menuAt.current = { x, y }), cm.at(x, y, folderMenu(f))), { id: f.id, open: isOpen })}
            style={pad(depth)}
            className="suite-nav-item flex h-8 pointer-coarse:h-10 min-w-0 flex-1 cursor-grab items-center gap-1.5 pr-1 text-left text-[13.5px] pointer-coarse:text-[15px] active:cursor-grabbing"
          >
            <Icon name={isOpen ? "chevron-down" : "chevron-right"} className="text-muted" />
            <span style={f.data.color ? { color: f.data.color } : undefined} className="reading-folder-icon flex">
              <Icon name="folder" />
            </span>
            {f.data.color && <span aria-hidden className="folder-dot" style={{ background: f.data.color }} />}
            <span className="truncate font-semibold tracking-[-0.01em]">{f.data.name}</span>
          </button>
          <span className="hidden opacity-0 transition-opacity duration-100 group-focus-within:opacity-100 group-hover:opacity-100 md:flex">
            <IconBtn icon="file-plus" label={`New page in ${f.data.name}`} onClick={() => startCreate(f.id, "page")} />
            <IconBtn icon="folder-plus" label={`New folder in ${f.data.name}`} onClick={() => startCreate(f.id, "folder")} />
          </span>
          <button className="flex h-8 w-8 shrink-0 items-center justify-center text-xs pointer-coarse:size-11" aria-label={"Options for " + f.data.name} onClick={(e) => showMenu(e, folderMenu(f))}>
            •••
          </button>
        </div>
        {isOpen && <ul  className="enter [--enter-y:-4px]">{renderChildren(f.id, depth + 1)}</ul>}
      </li>
    );
  }

  function renderChildren(parent: string | null, depth: number) {
    return (
      <>
        {creating && creating.parent === parent && (
          <InlineInput
            icon={creating.kind === "folder" ? "folder" : creating.kind === "canvas" ? "canvas" : "file"}
            depth={depth}
            label={creating.kind === "folder" ? "New folder name" : creating.kind === "canvas" ? "New drawing name" : "New page name"}
            onSubmit={commitCreate}
            onCancel={() => setCreating(null)}
          />
        )}
        {childFolders(folders, parent).map((f) => renderFolder(f, depth))}
        {childPages(pages, folders, parent).map((p) => renderPage(p, depth, parent))}
      </>
    );
  }

  const empty = folders.length === 0 && pages.length === 0 && !creating;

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
