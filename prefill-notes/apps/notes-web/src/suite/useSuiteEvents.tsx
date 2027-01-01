import type { Item } from "./storage";
import { useEffect } from "react";

import type { useSuiteState } from "./useSuiteState";
import type { useSuitePersistence } from "./useSuitePersistence";
import type { useSuiteFileActions } from "./useSuiteFileActions";
import type { useSuiteNavigation } from "./useSuiteNavigation";
import type { useSuiteLibrary } from "./useSuiteLibrary";
import type { useSuiteSelection } from "./useSuiteSelection";
type Options = Pick<ReturnType<typeof useSuiteState>, "app" | "view" | "checked" | "setChecked" | "bulkMove" | "pick" | "moreMenu" | "setMoreMenu" | "newMenu" | "fileMenu" | "setFileMenu" | "settings" | "sharing" | "storageOpen" | "palette" | "itemsRef" | "dialog" | "ask" | "selectionAnchor" | "current" | "file">
  & Pick<ReturnType<typeof useSuitePersistence>, "act" | "save">
  & Pick<
  ReturnType<typeof useSuiteFileActions>,
    "deleteForeverBatch"
>
  & Pick<
  ReturnType<typeof useSuiteNavigation>,
    "home"
>
  & Pick<
  ReturnType<typeof useSuiteLibrary>,
    "visible"
>
  & Pick<
  ReturnType<typeof useSuiteSelection>,
    "bulkTrash"
>
  & { paletteOpenItem: (item: Item) => void };

export function useSuiteEvents({ app, view, checked, setChecked, bulkMove, pick, moreMenu, setMoreMenu, newMenu, fileMenu, setFileMenu, settings, sharing, storageOpen, palette, itemsRef, dialog, ask, selectionAnchor, current, file, act, save, deleteForeverBatch, home, visible, bulkTrash, paletteOpenItem }: Options) {
  useEffect(() => {
    if (current || settings || palette || sharing || storageOpen || file || bulkMove || dialog) return;
    if (view === "Home") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      if (target && target.closest("input, textarea, select, [contenteditable='true'], dialog[open]")) return;
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        if (fileMenu) {
          e.preventDefault();
          setFileMenu(null);
        } else if (checked.size > 0) {
          e.preventDefault();
          setChecked(new Set());
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        if (!visible.length) return;
        e.preventDefault();
        setChecked(new Set(visible.map((i) => i.id)));
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!visible.length) return;
        e.preventDefault();
        const activeId = (document.activeElement?.closest("[data-item-id]") as HTMLElement | null)?.dataset.itemId;
        const singleSelected = checked.size === 1 ? [...checked][0] : activeId;
        const curIdx = singleSelected ? visible.findIndex((i) => i.id === singleSelected) : -1;
        const nextIdx = e.key === "ArrowDown"
          ? (curIdx < 0 ? 0 : Math.min(visible.length - 1, curIdx + 1))
          : (curIdx < 0 ? visible.length - 1 : Math.max(0, curIdx - 1));
        const nextItem = visible[nextIdx];
        if (!nextItem) return;
        selectionAnchor.current = nextItem.id;
        setChecked(new Set([nextItem.id]));
        const el = document.querySelector<HTMLElement>(`[data-item-id="${nextItem.id}"]`);
        el?.focus();
        el?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (e.key === " " && app === "drive" && checked.size === 1 && !fileMenu && !newMenu && !moreMenu && !e.metaKey && !e.ctrlKey && !e.altKey && !e.defaultPrevented) {
        if (target && target.closest("button, a, [role='menuitem']")) return;
        const only = visible.find((i) => checked.has(i.id));
        if (!only) return;
        e.preventDefault();
        pick(only.id);
        return;
      }
      if (e.key === "Enter" && checked.size === 1) {
        if (target && target.closest("button, a, [role='menuitem']")) return;
        const only = visible.find((i) => checked.has(i.id));
        if (!only) return;
        e.preventDefault();
        if (only.data.type === "folder" && !only.data.driveTrash) home(only.id);
        else paletteOpenItem(only);
        return;
      }
      if (e.key === "F2" && checked.size === 1) {
        const only = itemsRef.current.find((i) => checked.has(i.id) && !i.data.driveTrash);
        if (!only) return;
        e.preventDefault();
        act(async () => {
          const name = (await ask("Rename", only.data.name, "Rename"))?.trim();
          if (name) await save({ ...only, data: { ...only.data, name } });
        });
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && checked.size > 0) {
        e.preventDefault();
        if (view === "Trash") {
          const trashSel = itemsRef.current.filter((i) => checked.has(i.id) && !!i.data.driveTrash);
          if (trashSel.length) {
            act(() => deleteForeverBatch(trashSel, `Permanently delete ${trashSel.length} item${trashSel.length === 1 ? "" : "s"}? This cannot be undone.`));
          }
        } else {
          act(bulkTrash);
        }
      }
    };
    addEventListener("keydown", onKeyDown);
    return () => removeEventListener("keydown", onKeyDown);
  });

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
}
