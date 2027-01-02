import { flat } from "./group-tools";

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { useContextMenu, type MenuItem } from "../ContextMenu";
import { type IconName } from "../icons";
import { TYPE_PAGE, TYPE_TAB, dragHas, dragging } from "../notes/dnd";
import { pathOf } from "../notes/tree";
import type { Entry, Page } from "../notes/types";
import { MAX_GROUPS, leafCount, type Edge, type Leaf } from "../notes/workspace";
import { modKey } from "../platform";

import { GroupCtx, Zone, zoneAt } from "./group-tools";

export function useGroupController({ leaf, index, ctx }: { leaf: Leaf; index: number; ctx: GroupCtx }) {
  const { ws, dispatch, pages, folders } = ctx;
  const cm = useContextMenu();
  const strip = useRef<HTMLDivElement>(null);
  const [tabDrop, setTabDrop] = useState<number | null>(null);
  const [zone, setZone] = useState<Zone | null>(null);
  const focused = leaf.id === ws.focus;
  const count = leafCount(ws);
  const canSplit = count < MAX_GROUPS && !ctx.phone;
  const active = leaf.active ? pages.get(leaf.active) : undefined;
  const tabs = leaf.tabs.filter((t) => pages.has(t));

  // keep the active tab in view when there are more tabs than fit
  useEffect(() => {
    if (leaf.active) strip.current?.querySelector(`[data-tab="${CSS.escape(leaf.active)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [leaf.active, tabs.length]);

  const newId = () => crypto.randomUUID();
  const split = (edge: Edge, page?: string) => dispatch({ type: "split", group: leaf.id, edge, id: newId(), page });
  const path = (p: Entry<Page>) => [...pathOf(folders, p.data.notebook).map((f) => f.data.name), p.data.title || "Untitled"].join(" / ");

  // ── dropping tabs and pages from the sidebar

  const readDrag = (e: DragEvent): { page: string; from?: string } | null => {
    const raw = e.dataTransfer.getData(TYPE_TAB);
    if (raw) {
      try {
        const v = JSON.parse(raw);
        if (typeof v.page === "string" && typeof v.from === "string") return v;
      } catch {
        /* not ours */
      }
      return null;
    }
    const page = e.dataTransfer.getData(TYPE_PAGE);
    return page && pages.has(page) ? { page } : null;
  };

  /** Dropping a group's only tab on itself would do nothing, so don't offer it. */
  const pointless = () => dragging.tab?.from === leaf.id && leaf.tabs.length === 1;

  function dropOnTabs(e: DragEvent, at: number) {
    e.preventDefault();
    e.stopPropagation();
    setTabDrop(null);
    const d = readDrag(e);
    if (!d) return;
    if (d.from) dispatch({ type: "move", page: d.page, from: d.from, to: leaf.id, index: at });
    else dispatch({ type: "open", page: d.page, group: leaf.id });
  }

  function overTabs(e: DragEvent, at: number) {
    if (!dragHas(e, TYPE_TAB, TYPE_PAGE)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    setZone(null);
    setTabDrop(at);
  }

  function overBody(e: DragEvent) {
    if (!dragHas(e, TYPE_TAB, TYPE_PAGE)) return;
    // capture phase: the editor must not also treat this as a text drop
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    if (pointless()) return setZone(null);
    const z = zoneAt(e, e.currentTarget.getBoundingClientRect());
    setTabDrop(null);
    setZone(z !== "center" && !canSplit ? "center" : z);
  }

  function dropOnBody(e: DragEvent) {
    if (!dragHas(e, TYPE_TAB, TYPE_PAGE)) return;
    e.preventDefault();
    e.stopPropagation();
    const z = zone ?? "center";
    setZone(null);
    const d = readDrag(e);
    if (!d || pointless()) return;
    if (z !== "center") dispatch({ type: "split", group: leaf.id, edge: z, id: newId(), page: d.page, from: d.from });
    else if (d.from) dispatch({ type: "move", page: d.page, from: d.from, to: leaf.id });
    else dispatch({ type: "open", page: d.page, group: leaf.id });
  }

  // ── the tab menu: what you'd expect from a browser, plus the editor things

  function tabMenu(e: React.MouseEvent, id: string) {
    const p = pages.get(id);
    if (!p) return;
    const pinned = leaf.pinned.includes(id);
    const at = leaf.tabs.indexOf(id);
    const loose = leaf.tabs.filter((t) => !leaf.pinned.includes(t));
    const others = ws.closed.some((c) => !leaf.tabs.includes(c));
    const next = count > 1 ? true : false;
    const items: MenuItem[] = [
      { label: pinned ? "Unpin tab" : "Pin tab", icon: "pin", hint: "Alt P", onSelect: () => dispatch({ type: "pin", group: leaf.id, page: id, pinned: !pinned }) },
      "sep",
      { label: "Close", icon: "x", hint: "Alt W", onSelect: () => dispatch({ type: "close", group: leaf.id, page: id }) },
      { label: "Close other tabs", disabled: loose.filter((t) => t !== id).length === 0, onSelect: () => dispatch({ type: "closeOthers", group: leaf.id, page: id }) },
      { label: "Close tabs to the right", disabled: !leaf.tabs.slice(at + 1).some((t) => !leaf.pinned.includes(t)), onSelect: () => dispatch({ type: "closeRight", group: leaf.id, page: id }) },
      { label: "Close all tabs", disabled: loose.length === 0, onSelect: () => dispatch({ type: "closeAll", group: leaf.id }) },
      { label: "Reopen closed tab", icon: "undo", hint: "Alt ⇧ T", disabled: !others, onSelect: () => dispatch({ type: "reopen" }) },
      "sep",
      { label: "Split right", icon: "split-right", hint: `${modKey} \\`, disabled: !canSplit, onSelect: () => split("right", id) },
      { label: "Split down", icon: "split-down", hint: `${modKey} ⇧ \\`, disabled: !canSplit, onSelect: () => split("bottom", id) },
      ...(next
        ? [{ label: "Move to the other group", icon: "split-right" as IconName, onSelect: () => moveToOther(id) }]
        : []),
      "sep",
      { label: "Show in sidebar", icon: "folder", onSelect: () => ctx.onReveal(id) },
      { label: "Copy path", icon: "copy", onSelect: () => void navigator.clipboard?.writeText(path(p)) },
      { label: "Export as markdown", icon: "download", onSelect: () => ctx.onExport(p) },
    ];
    cm.show(e, items);
  }

  function moveToOther(page: string) {
    const order = flat(ws);
    const i = order.indexOf(leaf.id);
    const to = order[(i + 1) % order.length];
    if (to !== leaf.id) dispatch({ type: "move", page, from: leaf.id, to });
  }

  function moreMenu(e: React.MouseEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const loose = leaf.tabs.filter((t) => !leaf.pinned.includes(t));
    cm.at(r.right - 190, r.bottom + 2, [
      ...(active
        ? [
            { label: "Page options", onSelect: () => ctx.library({ kind: "manage", id: active.id }) },
            {
              label: leaf.pinned.includes(active.id) ? "Unpin tab" : "Pin tab",
              onSelect: () => dispatch({ type: "pin", group: leaf.id, page: active.id, pinned: !leaf.pinned.includes(active.id) }),
            },
          ]
        : []),
      { label: "Single editor", icon: "file", disabled: count < 2, onSelect: () => dispatch({ type: "single" }) },
      { label: "Split right", icon: "split-right", hint: `${modKey} \\`, disabled: !leaf.active || !canSplit, onSelect: () => split("right") },
      { label: "Split down", icon: "split-down", hint: `${modKey} ⇧ \\`, disabled: !leaf.active || !canSplit, onSelect: () => split("bottom") },
      "sep",
      {
        label: "Reopen closed tab",
        icon: "undo",
        hint: "Alt ⇧ T",
        disabled: !ws.closed.some((c) => !leaf.tabs.includes(c)),
        onSelect: () => dispatch({ type: "reopen" }),
      },
      { label: "Close all tabs", icon: "x", disabled: loose.length === 0, onSelect: () => dispatch({ type: "closeAll", group: leaf.id }) },
      "sep",
      { label: "Make all panes equal", disabled: count < 2, onSelect: () => dispatch({ type: "equalize" }) },
    ]);
  }

  // ── keyboard inside the tab strip

  function tabKeys(e: KeyboardEvent, id: string) {
    const i = tabs.indexOf(id);
    const go = (n: number) => {
      e.preventDefault();
      const to = tabs[(n + tabs.length) % tabs.length];
      dispatch({ type: "activate", group: leaf.id, page: to });
      requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(to)}"]`)?.focus());
    };
    if (e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(tabs.length - 1);
    else if (e.key === "Delete") {
      e.preventDefault();
      dispatch({ type: "close", group: leaf.id, page: id });
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      dispatch({ type: "activate", group: leaf.id, page: id });
    } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      const r = e.currentTarget.getBoundingClientRect();
      tabMenu({ clientX: r.left + 12, clientY: r.bottom, preventDefault() {}, stopPropagation() {} } as React.MouseEvent, id);
    }
  }

  const compact = ctx.focusMode && !ctx.phone;
  return {
    active,
    canSplit,
    cm,
    compact,
    ctx,
    dispatch,
    dropOnBody,
    dropOnTabs,
    focused,
    index,
    leaf,
    moreMenu,
    overBody,
    overTabs,
    pages,
    path,
    setTabDrop,
    setZone,
    split,
    strip,
    tabDrop,
    tabKeys,
    tabMenu,
    tabs,
    ws,
    zone,
  };
}
