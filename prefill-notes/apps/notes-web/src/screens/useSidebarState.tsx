import { pageRow, folderRow, pulseAfterMove } from "../reading-motion";

import type {LibraryView} from "./Library";
import { useEffect, useRef, useState } from "react";
import { useContextMenu, type MenuItem } from "../ContextMenu";

import { canMoveFolder, pathOf, subtree, type Folder } from "../notes/tree";
import type { Entry, Page } from "../notes/types";

import { usePhone } from "../device";

import { Notes, Creating, Drag } from "./sidebar-tools";
export type SidebarProps = {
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
};

export function useSidebarState(previous: SidebarProps) {
  const {
    library,
    notes,
    onOpen,
    reveal,
    newFolder,
  } = previous;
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

  return {
    folders,
    pages,
    phone,
    open,
    creating,
    setCreating,
    renaming,
    setRenaming,
    drag,
    setDrag,
    over,
    setOver,
    iconFor,
    setIconFor,
    colorFor,
    setColorFor,
    previews,
    setPreviews,
    cm,
    menuAt,
    showMenu,
    moveMenu,
    expand,
    toggle,
    startCreate,
    commitCreate,
    removeFolder,
    removePage,
  };
}
