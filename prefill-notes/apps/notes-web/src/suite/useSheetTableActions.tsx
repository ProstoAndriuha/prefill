import { useMemo } from "react";
import { col } from "./grid";
import { findInWorkbook, replaceAllMatches, replaceMatch } from "./sheets-find";
import { applyAlternatingColors, createBlankTable, formatRangeAsTable, removeTableFormatting, resolveTableTarget, type TableOptions } from "./sheets-tables";
import { area } from "./sheet-format";
import type { SheetTableInput } from "./sheet-context";

export function useSheetTableActions(ctx: SheetTableInput) {
  const { model, redraw, fail, setMenu, setPopover, painterStyle, setPainterStyle, findQuery, findReplace, findOpts, findMatches, setFindMatches, findIndex, setFindIndex, repaint, focusSheet, flash, commit, goToMatch, sel, st, font, sheetIndex, applyStyle } = ctx;
  const toggleFormatPainter = () => {
    if (painterStyle) {
      setPainterStyle(null);
      return;
    }
    if (st?.style) {
      setPainterStyle(st.style);
      setPopover(null);
      setMenu(null);
      flash("Format painter active — click or drag a range");
    }
  };

  const findNext = (dir: 1 | -1) => {
    if (!findMatches.length) return;
    const next = (findIndex + dir + findMatches.length) % findMatches.length;
    setFindIndex(next);
    goToMatch(findMatches[next]);
  };

  const doReplaceCurrent = () => {
    const match = findMatches[findIndex];
    if (!match) return;
    if (replaceMatch(model, match, findQuery, findReplace, findOpts)) {
      const updated = findInWorkbook(model, findQuery, findOpts);
      setFindMatches(updated);
      const nextIdx = updated.length ? Math.min(findIndex, updated.length - 1) : 0;
      setFindIndex(nextIdx);
      if (updated[nextIdx]) goToMatch(updated[nextIdx]);
      else repaint();
      commit();
      flash("Replaced 1 match");
    }
  };

  const doReplaceAll = () => {
    const count = replaceAllMatches(model, findMatches, findQuery, findReplace, findOpts);
    if (count > 0) {
      const updated = findInWorkbook(model, findQuery, findOpts);
      setFindMatches(updated);
      setFindIndex(0);
      repaint();
      commit();
      flash(`Replaced ${count} ${count === 1 ? "match" : "matches"}`);
    }
  };

  const currentFontSize = Math.round(font?.sz ?? 11);
  const currentFontFamily = font?.name || "Arial";
  const bumpFontSize = (delta: number) => {
    const next = Math.max(6, Math.min(96, currentFontSize + delta));
    applyStyle("font.size", String(next));
    focusSheet();
  };

  const tableTarget = useMemo(() => resolveTableTarget(model), [model, redraw, sel?.top, sel?.left, sel?.bottom, sel?.right, sheetIndex]);
  const tableRangeLabel =
    tableTarget.top === tableTarget.bottom && tableTarget.left === tableTarget.right
      ? `${col(tableTarget.left - 1)}${tableTarget.top}`
      : `${col(tableTarget.left - 1)}${tableTarget.top}:${col(tableTarget.right - 1)}${tableTarget.bottom}`;

  const handleConvertTable = (opts: TableOptions) => {
    try {
      const t = resolveTableTarget(model);
      formatRangeAsTable(model, t.sheet, t.top, t.left, t.bottom, t.right, opts);
      setPopover(null);
      repaint();
      commit();
      flash("Formatted as table");
      focusSheet();
    } catch {
      fail("Could not format selection as table.");
    }
  };

  const handleCreateBlankTable = (opts: TableOptions & { rows: number; cols: number }) => {
    try {
      createBlankTable(model, opts);
      setPopover(null);
      repaint();
      commit();
      flash(`Inserted ${opts.rows}×${opts.cols} table`);
      focusSheet();
    } catch {
      fail("Could not insert table.");
    }
  };

  const handleAlternatingOnly = (themeId: string, hasHeader: boolean) => {
    try {
      const t = resolveTableTarget(model);
      applyAlternatingColors(model, t.sheet, t.top, t.left, t.bottom, t.right, themeId, hasHeader);
      setPopover(null);
      repaint();
      commit();
      flash("Alternating colors applied");
      focusSheet();
    } catch {
      fail("Could not apply alternating colors.");
    }
  };

  const handleRemoveTableFormatting = () => {
    try {
      const t = resolveTableTarget(model);
      removeTableFormatting(model, t.sheet, t.top, t.left, t.bottom, t.right);
      setPopover(null);
      repaint();
      commit();
      flash("Table formatting cleared");
      focusSheet();
    } catch {
      fail("Could not clear table formatting.");
    }
  };

  const duplicateCurrentSheet = () => {
    try {
      model.duplicateSheet(sheetIndex);
      repaint();
      commit();
      flash("Sheet duplicated");
    } catch {
      fail("Could not duplicate this sheet.");
    }
    setMenu(null);
  };

  const hideSelectedRows = (hidden: boolean) => {
    try {
      const a = area(model);
      model.setRowsHidden(a.sheet, a.row, a.row + a.height - 1, hidden);
      repaint();
      commit();
      flash(hidden ? "Rows hidden" : "Rows unhidden");
    } catch {
      /* ignore */
    }
    setMenu(null);
  };

  const hideSelectedCols = (hidden: boolean) => {
    try {
      const a = area(model);
      model.setColumnsHidden(a.sheet, a.column, a.column + a.width - 1, hidden);
      repaint();
      commit();
      flash(hidden ? "Columns hidden" : "Columns unhidden");
    } catch {
      /* ignore */
    }
    setMenu(null);
  };
  return { toggleFormatPainter, findNext, doReplaceCurrent, doReplaceAll, currentFontSize, currentFontFamily, bumpFontSize, tableTarget, tableRangeLabel, handleConvertTable, handleCreateBlankTable, handleAlternatingOnly, handleRemoveTableFormatting, duplicateCurrentSheet, hideSelectedRows, hideSelectedCols };
}
