import type { Link } from "@ironcalc/wasm-xlsx";
import { parseCellReference } from "./sheets-data";
import { useCallback, useEffect } from "react";

import { findInWorkbook, type FindMatch } from "./sheets-find";
import { formulaHelp } from "./sheet-ui";
import type { SheetEditorInput } from "./sheet-context";

export function useSheetInteraction(ctx: SheetEditorInput) {
  const { model, setTick, menu, setMenu, popover, setPopover, painterStyle, setPainterStyle, findOpen, setFindOpen, setFindExpanded, findQuery, findOpts, setFindMatches, setFindIndex, findInputRef, setAssist, lastCellRef, stage, painterRef, focusSheet, fail, setLinkDialogOpen, modelRef, repaint, commit, flash } = ctx;
  // Selection summary & active-cell switch detection (clears formula assist when moving cells).
  useEffect(() => {
    if (!model) return;
    const beat = (e?: Event) => {
      const target = e?.target as Element | null;
      if (target?.closest?.(".sheet-pop, .sheet-modal, .sheet-find, .sheet-goto, .sheet-side-panel, .sheet-menu")) {
        return;
      }
      queueMicrotask(() => {
        try {
          const v = model.getSelectedView();
          const key = `${v.sheet}:${v.row}:${v.column}:${v.range.join(",")}`;
          if (lastCellRef.current && lastCellRef.current.split(":").slice(0, 3).join(":") !== `${v.sheet}:${v.row}:${v.column}`) {
            setAssist(null);
          }
          if (!e || lastCellRef.current !== key) {
            lastCellRef.current = key;
            setTick((t) => t + 1);
          }
        } catch {
          /* ignore */
        }
      });
    };
    const names = ["pointerup", "keyup", "click", "focusout", "paste"];
    names.forEach((n) => window.addEventListener(n, beat, true));
    const timer = window.setInterval(() => beat(), 500);
    return () => {
      names.forEach((n) => window.removeEventListener(n, beat, true));
      clearInterval(timer);
    };
  }, [model]);

  // Close menus, popovers & Find bar on outside click or Escape, returning focus to the sheet.
  useEffect(() => {
    if (!menu && !popover && !findOpen) return;
    const off = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest(".sheet-menu-wrap")) setMenu(null);
      if (!target?.closest(".sheet-pop-wrap")) setPopover(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenu(null);
        setPopover(null);
        if (findOpen) setFindOpen(false);
        focusSheet();
      }
    };
    addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc);
    };
  }, [menu, popover, findOpen, focusSheet]);

  // Formula assistant: watch what is typed in the formula bar, clear on Enter/Tab/Escape/blur.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onInput = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (!t || !t.closest(".ic-formula-bar-formula-container")) return;
      const value = (t as HTMLInputElement).value ?? t.textContent ?? "";
      setAssist(formulaHelp(value));
    };
    const onFocusOut = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest(".ic-formula-bar-formula-container")) {
        setAssist(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === "Tab") {
        setAssist(null);
      }
    };
    el.addEventListener("input", onInput, true);
    el.addEventListener("focusout", onFocusOut, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      el.removeEventListener("input", onInput, true);
      el.removeEventListener("focusout", onFocusOut, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [model]);

  // Format Painter: apply copied style to the next clicked/selected cell or range.
  useEffect(() => {
    if (!painterStyle || !model) return;
    const el = stage.current;
    if (!el) return;
    const onPointerUp = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".sheet-canvas")) return;
      if (target.closest(".ic-formula-bar-root, .ic-sheet-tab-bar-container")) return;
      queueMicrotask(() => {
        const book = modelRef.current;
        const st = painterRef.current;
        if (!book || !st) return;
        try {
          book.onPasteStyles([[st]]);
          setPainterStyle(null);
          repaint();
          commit();
          flash("Formatting applied");
        } catch {
          setPainterStyle(null);
        }
      });
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPainterStyle(null);
        flash("Format painter cancelled");
      }
    };
    el.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("keydown", onEsc);
    return () => {
      el.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("keydown", onEsc);
    };
  }, [painterStyle, model, repaint, commit, flash]);

  // Navigate active view to a Find match.
  const goToMatch = useCallback(
    (match: FindMatch | undefined) => {
      const book = modelRef.current;
      if (!book || !match) return;
      try {
        if (book.getSelectedSheet() !== match.sheet) {
          book.setSelectedSheet(match.sheet);
        }
        book.setSelectedCell(match.row, match.column);
        book.setTopLeftVisibleCell(Math.max(1, match.row - 4), Math.max(1, match.column - 2));
        repaint();
      } catch {
        /* ignore */
      }
    },
    [repaint],
  );

  // Re-run Find whenever query or options change while open.
  useEffect(() => {
    if (!findOpen || !modelRef.current) return;
    if (!findQuery) {
      setFindMatches([]);
      setFindIndex(0);
      return;
    }
    const hits = findInWorkbook(modelRef.current, findQuery, findOpts);
    setFindMatches(hits);
    setFindIndex(0);
    if (hits.length > 0) goToMatch(hits[0]);
  }, [findOpen, findQuery, findOpts, goToMatch]);

  const openFind = useCallback((replaceMode: boolean) => {
    setFindOpen(true);
    setFindExpanded(replaceMode);
    setMenu(null);
    setPopover(null);
    queueMicrotask(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }, []);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    focusSheet();
  }, [focusSheet]);
  const doJumpToRef = useCallback(
    (refText: string): boolean => {
      const book = modelRef.current;
      if (!book) return false;
      const names = book.getWorksheetsProperties().map((s) => s.name);
      const parsed = parseCellReference(refText, names);
      if (!parsed) return false;
      try {
        if (parsed.sheetIndex !== undefined && parsed.sheetIndex !== book.getSelectedSheet()) {
          book.setSelectedSheet(parsed.sheetIndex);
        }
        book.setSelectedCell(parsed.top, parsed.left);
        book.setSelectedRange(parsed.top, parsed.left, parsed.bottom, parsed.right);
        book.setTopLeftVisibleCell(Math.max(1, parsed.top - 3), Math.max(1, parsed.left - 1));
        repaint();
        focusSheet();
        return true;
      } catch {
        return false;
      }
    },
    [repaint, focusSheet],
  );

  const doSaveLink = useCallback(
    (link: Link, label: string) => {
      const book = modelRef.current;
      if (!book) return;
      try {
        const v = book.getSelectedView();
        book.setCellLink(v.sheet, v.row, v.column, link, label);
        book.evaluate();
        setLinkDialogOpen(false);
        repaint();
        commit();
        flash("Link saved");
        focusSheet();
      } catch {
        fail("Could not save link.");
      }
    },
    [repaint, commit, flash, focusSheet],
  );

  const doRemoveLink = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const v = book.getSelectedView();
      book.deleteCellLink(v.sheet, v.row, v.column);
      setLinkDialogOpen(false);
      repaint();
      commit();
      flash("Link removed");
      focusSheet();
    } catch {
      fail("Could not remove link.");
    }
  }, [repaint, commit, flash, focusSheet]);
  return { goToMatch, openFind, closeFind, doJumpToRef, doSaveLink, doRemoveLink };
}
