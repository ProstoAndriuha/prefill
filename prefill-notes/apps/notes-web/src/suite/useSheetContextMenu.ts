import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { col, parseCSV } from "./grid";
import type { SheetEditorContext } from "./sheet-context";
import { hitTestGrid, MAX_ROW, MAX_COL, type MenuState } from "./sheet-context-hit-test";

export function useSheetContextMenu(ctx: SheetEditorContext) {
  const {
    model,
    stage,
    mobileView,
    repaint,
    commit,
    flash,
    fail,
    focusSheet,
    setMenu,
    setPopover,
    sel,
    selRows,
    selCols,
  } = ctx;

  const [ctxMenu, setCtxMenu] = useState<MenuState | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; flipSub: boolean }>({ left: 0, top: 0, flipSub: false });
  const [openSub, setOpenSub] = useState<"paste" | "freeze" | "more" | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback(
    (refocus = true) => {
      setCtxMenu(null);
      setOpenSub(null);
      if (refocus) focusSheet();
    },
    [focusSheet],
  );

  // Intercept right-click on the worksheet grid (leaving sheet tab bar right-click intact)
  useEffect(() => {
    const el = stage.current;
    if (!el || mobileView !== "grid") return;

    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const sheetContainer = target?.closest(".ic-worksheet-sheet-container") as HTMLElement | null;
      if (!sheetContainer) return;

      e.preventDefault();
      e.stopPropagation();

      const rect = sheetContainer.getBoundingClientRect();
      const relX = e.clientX - rect.left;
      const relY = e.clientY - rect.top;
      const hit = hitTestGrid(model, relX, relY);

      if (hit) {
        const v = model.getSelectedView();
        const [r1, c1, r2, c2] = v.range;
        const top = Math.min(r1, r2);
        const bottom = Math.max(r1, r2);
        const left = Math.min(c1, c2);
        const right = Math.max(c1, c2);

        if (hit.target === "column") {
          const alreadyCol = top === 1 && bottom === MAX_ROW && hit.col >= left && hit.col <= right;
          if (!alreadyCol) {
            model.setSelectedCell(1, hit.col);
            model.setSelectedRange(1, hit.col, MAX_ROW, hit.col);
            repaint();
          }
        } else if (hit.target === "row") {
          const alreadyRow = left === 1 && right === MAX_COL && hit.row >= top && hit.row <= bottom;
          if (!alreadyRow) {
            model.setSelectedCell(hit.row, 1);
            model.setSelectedRange(hit.row, 1, hit.row, MAX_COL);
            repaint();
          }
        } else {
          const inside = hit.row >= top && hit.row <= bottom && hit.col >= left && hit.col <= right;
          if (!inside) {
            model.setSelectedCell(hit.row, hit.col);
            model.setSelectedRange(hit.row, hit.col, hit.row, hit.col);
            repaint();
          }
        }
      }

      setMenu(null);
      setPopover(null);
      setOpenSub(null);
      setCtxMenu({ x: e.clientX, y: e.clientY, target: hit?.target ?? "cell" });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
        const target = e.target as HTMLElement | null;
        if (target?.closest("input, textarea, select, .sheet-ctx-menu")) return;
        e.preventDefault();
        const outline = el.querySelector<HTMLElement>(".ic-worksheet-cell-outline");
        const rect = outline?.getBoundingClientRect() ?? el.getBoundingClientRect();
        setMenu(null);
        setPopover(null);
        setOpenSub(null);
        setCtxMenu({ x: rect.left + Math.min(rect.width, 80), y: rect.bottom + 4, target: "cell" });
      }
    };

    el.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      el.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [stage, model, mobileView, repaint, setMenu, setPopover]);

  // Clamp position inside viewport after measuring menu size
  useLayoutEffect(() => {
    if (!ctxMenu || !menuRef.current) return;
    const width = menuRef.current.offsetWidth;
    const height = menuRef.current.offsetHeight;
    const pad = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = ctxMenu.x;
    let top = ctxMenu.y;
    if (left + width > vw - pad) left = Math.max(pad, vw - width - pad);
    if (top + height > vh - pad) top = Math.max(pad, vh - height - pad);
    const flipSub = left + width + 210 > vw - pad;
    setPos({ left, top, flipSub });
    menuRef.current.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [ctxMenu]);

  // Submenus stay within the viewport even when the main menu scrolls.
  useLayoutEffect(() => {
    const submenu = menuRef.current?.querySelector<HTMLElement>(".sheet-ctx-submenu");
    const anchor = submenu?.parentElement?.getBoundingClientRect();
    if (!submenu || !anchor) return;
    const pad = 8;
    const width = submenu.offsetWidth;
    const height = submenu.offsetHeight;
    const right = anchor.right - 2;
    const left = right + width <= window.innerWidth - pad ? right : anchor.left - width + 2;
    submenu.style.left = Math.max(pad, Math.min(left, window.innerWidth - width - pad)) + "px";
    submenu.style.top = Math.max(pad, Math.min(anchor.top - 6, window.innerHeight - height - pad)) + "px";
  }, [openSub, pos]);

  // Dismiss on outside click, Escape, scroll, or window blur + keyboard navigation
  useEffect(() => {
    if (!ctxMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest(".sheet-ctx-menu")) close(false);
    };
    const onScroll = (e: Event) => {
      if (e.target === menuRef.current) {
        setPos((p) => ({ ...p }));
      } else if (!(e.target instanceof Element) || !e.target.closest(".sheet-ctx-submenu")) {
        close(false);
      }
    };
    const onBlur = () => close(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled), :scope > .sheet-ctx-sub-wrap > button:not(:disabled), :scope > .sheet-ctx-sub-wrap > .sheet-ctx-submenu > button:not(:disabled)') ?? []);
        if (!items.length) return;
        const idx = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = idx < 0 ? (e.key === "ArrowDown" ? 0 : items.length - 1) : (idx + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [ctxMenu, close]);

  if (!ctxMenu) return null;

  const copySelection = async (cut: boolean) => {
    try {
      const clip = model.copyToClipboard();
      await navigator.clipboard.writeText(clip.csv);
      if (cut) {
        const v = model.getSelectedView();
        const [r1, c1, r2, c2] = v.range;
        model.rangeClearContents(v.sheet, Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2));
        model.evaluate();
        repaint();
        commit();
        flash("Cut to clipboard");
      } else {
        flash("Copied to clipboard");
      }
    } catch {
      fail("Clipboard access denied. Use keyboard shortcuts instead.");
    }
    close();
  };

  const pasteTransposed = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const rows = parseCSV(text, text.includes("\t") ? "\t" : ",");
      const v = model.getSelectedView();
      model.pauseEvaluation();
      try {
        rows.forEach((row, r) => {
          row.forEach((val, c) => {
            const tr = v.row + c;
            const tc = v.column + r;
            if (tr <= MAX_ROW && tc <= MAX_COL) {
              if (val === "") model.rangeClearContents(v.sheet, tr, tc, tr, tc);
              else model.setUserInput(v.sheet, tr, tc, val);
            }
          });
        });
      } finally {
        model.resumeEvaluation();
      }
      model.evaluate();
      repaint();
      commit();
      flash("Pasted transposed");
    } catch {
      fail("Could not read clipboard text.");
    }
    close();
  };

  const rowCount = ctxMenu.target === "column" ? 1 : selRows;
  const colCount = ctxMenu.target === "row" ? 1 : selCols;
  const topRow = sel?.top ?? 1;
  const bottomRow = sel?.bottom ?? 1;
  const leftCol = sel?.left ?? 1;
  const rightCol = sel?.right ?? 1;

  const rowLabel = rowCount > 1 ? `${rowCount} rows` : `row ${topRow}`;
  const colLabel = colCount > 1 ? `columns ${col(leftCol - 1)}–${col(rightCol - 1)}` : `column ${col(leftCol - 1)}`;
  const rowInsertLabel = rowCount > 1 ? `${rowCount} rows` : "1 row";
  const colInsertLabel = colCount > 1 ? `${colCount} columns` : "1 column";

  return {
    ctx, ctxMenu, pos, openSub, setOpenSub, menuRef, close, copySelection, pasteTransposed,
    rowCount, colCount, topRow, bottomRow, leftCol, rightCol, rowLabel, colLabel, rowInsertLabel, colInsertLabel,
  };
}

export type SheetContextMenuModel = NonNullable<ReturnType<typeof useSheetContextMenu>>;
