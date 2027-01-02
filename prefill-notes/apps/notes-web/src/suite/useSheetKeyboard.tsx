import { useEffect } from "react";
import { expandSelectionToEdge } from "./sheets-data";
import { matchSheetShortcut } from "./sheets-shortcuts";
import { FMT, area } from "./sheet-format";
import { styleOf } from "./sheet-ui";
import type { SheetDataInput } from "./sheet-context";

export function useSheetKeyboard(ctx: SheetDataInput) {
  const { model, setMenu, setPopover, setLinkDialogOpen, setGotoOpen, setShortcutsOpen, mobileView, modelRef, repaint, flash, commit, openFind, insertTodayDate, pasteValuesOnly, handleSelectAll, insertCurrentTime, doFillDown, doFillRight } = ctx;
  // Comprehensive Google Sheets + Google Docs keyboard shortcuts
  useEffect(() => {
    if (!model) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          !!target.closest(".ic-cell-editor, .ic-formula-bar-formula-container, .sheet-find, .sheet-modal, .sheet-goto"));

      // Backspace on a multi-cell selection clears the entire selection (Google Sheets behavior)
      if (!inEditable && mobileView === "grid" && e.key === "Backspace" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        const book = modelRef.current;
        if (book) {
          const v = book.getSelectedView();
          const [r1, c1, r2, c2] = v.range;
          if (r1 !== r2 || c1 !== c2) {
            e.preventDefault();
            e.stopPropagation();
            book.rangeClearContents(v.sheet, Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2));
            book.evaluate();
            repaint();
            commit();
            return;
          }
        }
      }

      const action = matchSheetShortcut(e);
      if (!action) return;

      // Always allow Find, Replace, Go To, and Shortcuts modal even if focus is in a toolbar/menu
      if (action === "find") {
        e.preventDefault();
        openFind(false);
        return;
      }
      if (action === "replace") {
        e.preventDefault();
        openFind(true);
        return;
      }
      if (action === "shortcuts") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (action === "goto") {
        e.preventDefault();
        setGotoOpen(true);
        return;
      }

      if (inEditable || mobileView !== "grid") return;

      const book = modelRef.current;
      if (!book) return;

      const applyQuickStyle = (path: string, value: string, msg?: string) => {
        try {
          book.updateRangeStyle(area(book), path, value);
          repaint();
          commit();
          if (msg) flash(msg);
        } catch {
          /* ignore */
        }
      };

      const cur = styleOf(book);
      e.preventDefault();
      e.stopPropagation();

      switch (action) {
        case "bold":
          applyQuickStyle("font.b", String(!cur?.style.font.b));
          break;
        case "italic":
          applyQuickStyle("font.i", String(!cur?.style.font.i));
          break;
        case "underline":
          applyQuickStyle("font.u", String(!cur?.style.font.u));
          break;
        case "strikethrough":
          applyQuickStyle("font.strike", String(!cur?.style.font.strike));
          break;
        case "clear-formatting": {
          const a = area(book);
          book.rangeClearFormatting(a.sheet, a.row, a.column, a.row + a.height - 1, a.column + a.width - 1);
          repaint();
          commit();
          flash("Formatting cleared");
          break;
        }
        case "align-left":
          applyQuickStyle("alignment.horizontal", "left");
          break;
        case "align-center":
          applyQuickStyle("alignment.horizontal", "center");
          break;
        case "align-right":
          applyQuickStyle("alignment.horizontal", "right");
          break;
        case "font-inc": {
          const next = Math.min(96, Math.round(cur?.style.font.sz ?? 11) + 1);
          applyQuickStyle("font.size", String(next));
          break;
        }
        case "font-dec": {
          const next = Math.max(6, Math.round(cur?.style.font.sz ?? 11) - 1);
          applyQuickStyle("font.size", String(next));
          break;
        }
        case "fmt-number":
          applyQuickStyle("num_fmt", FMT.number, "Formatted as number");
          break;
        case "fmt-time":
          applyQuickStyle("num_fmt", FMT.time, "Formatted as time");
          break;
        case "fmt-date":
          applyQuickStyle("num_fmt", FMT.date, "Formatted as date");
          break;
        case "fmt-currency":
          applyQuickStyle("num_fmt", FMT.currency, "Formatted as currency");
          break;
        case "fmt-percent":
          applyQuickStyle("num_fmt", FMT.percent, "Formatted as percent");
          break;
        case "fmt-sci":
          applyQuickStyle("num_fmt", FMT.scientific, "Formatted as scientific");
          break;
        case "fill-down":
          doFillDown();
          break;
        case "fill-right":
          doFillRight();
          break;
        case "paste-values":
          void pasteValuesOnly();
          break;
        case "insert-date":
          insertTodayDate();
          break;
        case "insert-time":
          insertCurrentTime();
          break;
        case "select-all":
          handleSelectAll();
          break;
        case "link":
          setMenu(null);
          setPopover(null);
          setLinkDialogOpen(true);
          break;
        case "table":
          setMenu(null);
          setPopover((p) => (p === "table" ? null : "table"));
          break;
        case "undo":
          if (book.canUndo()) {
            book.undo();
            repaint();
            commit();
          }
          break;
        case "redo":
          if (book.canRedo()) {
            book.redo();
            repaint();
            commit();
          }
          break;
        case "select-edge-up":
          expandSelectionToEdge(book, "ArrowUp");
          repaint();
          break;
        case "select-edge-down":
          expandSelectionToEdge(book, "ArrowDown");
          repaint();
          break;
        case "select-edge-left":
          expandSelectionToEdge(book, "ArrowLeft");
          repaint();
          break;
        case "select-edge-right":
          expandSelectionToEdge(book, "ArrowRight");
          repaint();
          break;
        case "move-up":
          book.onArrowUp();
          repaint();
          break;
        case "insert-row": {
          const a = area(book);
          book.insertRows(a.sheet, a.row, a.height);
          repaint();
          commit();
          flash(a.height > 1 ? `Inserted ${a.height} rows above` : "Inserted 1 row above");
          break;
        }
        case "delete-row": {
          const a = area(book);
          book.deleteRows(a.sheet, a.row, a.height);
          repaint();
          commit();
          flash(a.height > 1 ? `Deleted ${a.height} rows` : "Deleted row");
          break;
        }
        case "hide-row": {
          const a = area(book);
          book.setRowsHidden(a.sheet, a.row, a.row + a.height - 1, true);
          repaint();
          commit();
          flash("Rows hidden");
          break;
        }
        case "unhide-row": {
          const a = area(book);
          book.setRowsHidden(a.sheet, a.row, a.row + a.height - 1, false);
          repaint();
          commit();
          flash("Rows unhidden");
          break;
        }
        case "hide-col": {
          const a = area(book);
          book.setColumnsHidden(a.sheet, a.column, a.column + a.width - 1, true);
          repaint();
          commit();
          flash("Columns hidden");
          break;
        }
        case "unhide-col": {
          const a = area(book);
          book.setColumnsHidden(a.sheet, a.column, a.column + a.width - 1, false);
          repaint();
          commit();
          flash("Columns unhidden");
          break;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    model,
    openFind,
    insertTodayDate,
    insertCurrentTime,
    pasteValuesOnly,
    handleSelectAll,
    doFillDown,
    doFillRight,
    mobileView,
    repaint,
    commit,
    flash,
  ]);
  return {  };
}
