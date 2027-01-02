import { pageRow, folderRow, pulseAfterMove, pulseReadingElement } from "../reading-motion";

import { type DragEvent, type KeyboardEvent } from "react";
import { type MenuItem } from "../ContextMenu";

import { TYPE_FOLDER, TYPE_PAGE, dragHas } from "../notes/dnd";

import { isCanvas } from "../notes/page";
import { canMoveFolder, type Folder } from "../notes/tree";
import type { Entry, Page } from "../notes/types";
import { BASE } from "../base";

import { Drag, ROOT } from "./sidebar-tools";
import type { SidebarProps } from "./useSidebarState";
import type { useSidebarState } from "./useSidebarState";

export function useSidebarInteractions(previous: SidebarProps
  & ReturnType<typeof useSidebarState>) {
  const {
    notes,
    onOpen,
    onOpenSide,
    onExportPage,
    onDropFiles,
    folders,
    pages,
    setRenaming,
    drag,
    setDrag,
    setOver,
    setIconFor,
    setColorFor,
    moveMenu,
    expand,
    toggle,
    startCreate,
    removeFolder,
    removePage,
  } = previous;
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

  return {
    dragStart,
    dragEnd,
    dragOver,
    drop,
    pageMenu,
    folderMenu,
    rootMenu,
    rowKeys,
  };
}
