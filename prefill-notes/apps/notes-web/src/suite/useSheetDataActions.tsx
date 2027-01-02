import { useCallback } from "react";

import { sheetSelectionMotion } from "./product-motion";
import { dataRegionBounds, populatedCells } from "./workbook";
import { parseCSV } from "./grid";

import { autoFitColumns } from "./sheets-tables";
import { currentTimeString, fillDown, fillRight, removeDuplicates, splitTextToColumns, transposeSelection, trimWhitespace } from "./sheets-data";
import { todayIso } from "./sheet-format";
import type { SheetEditorInput } from "./sheet-context";

export function useSheetDataActions(ctx: SheetEditorInput) {
  const { fail, setSplitOpen, sortHasHeader, stage, modelRef, repaint, focusSheet, flash, commit } = ctx;
  const insertTodayDate = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const v = book.getSelectedView();
      const iso = todayIso();
      book.setUserInput(v.sheet, v.row, v.column, iso);
      book.evaluate();
      repaint();
      commit();
      flash(`Inserted ${iso}`);
    } catch {
      fail("Could not insert today's date.");
    }
  }, [repaint, commit, flash]);

  const pasteValuesOnly = useCallback(async () => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const rows = parseCSV(text, text.includes("\t") ? "\t" : ",");
      const v = book.getSelectedView();
      book.pauseEvaluation();
      try {
        rows.forEach((row, r) => {
          row.forEach((val, c) => {
            if (val === "") book.rangeClearContents(v.sheet, v.row + r, v.column + c, v.row + r, v.column + c);
            else book.setUserInput(v.sheet, v.row + r, v.column + c, val);
          });
        });
      } finally {
        book.resumeEvaluation();
      }
      book.evaluate();
      repaint();
      commit();
      sheetSelectionMotion(stage.current, "paste");
      flash("Values pasted");
    } catch {
      fail("Could not read clipboard text. Allow clipboard access or use Ctrl/Cmd+Shift+V.");
    }
  }, [repaint, commit, flash]);

  const handleSelectAll = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    const v = book.getSelectedView();
    const [r1, c1, r2, c2] = v.range;
    const top = Math.min(r1, r2),
      left = Math.min(c1, c2),
      bottom = Math.max(r1, r2),
      right = Math.max(c1, c2);
    const region = dataRegionBounds(book, v.sheet, v.row, v.column);
    if (region) {
      const matchesRegion = top === region.top && left === region.left && bottom === region.bottom && right === region.right;
      if (!matchesRegion) {
        book.setSelectedCell(region.top, region.left);
        book.setSelectedRange(region.top, region.left, region.bottom, region.right);
        repaint();
        return;
      }
      const { maxRow, maxCol } = populatedCells(book, v.sheet);
      if (maxRow > 0 && maxCol > 0 && !(top === 1 && left === 1 && bottom === maxRow && right === maxCol)) {
        book.setSelectedCell(1, 1);
        book.setSelectedRange(1, 1, maxRow, maxCol);
        repaint();
        return;
      }
    }
    book.setSelectedCell(1, 1);
    book.setSelectedRange(1, 1, 1048576, 16384);
    repaint();
  }, [repaint]);

  const insertCurrentTime = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const v = book.getSelectedView();
      const time = currentTimeString();
      book.setUserInput(v.sheet, v.row, v.column, time);
      book.evaluate();
      repaint();
      commit();
      flash(`Inserted ${time}`);
    } catch {
      fail("Could not insert current time.");
    }
  }, [repaint, commit, flash]);

  const doFillDown = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const count = fillDown(book);
      if (count > 0) {
        repaint();
        commit();
        flash("Filled down");
      }
    } catch {
      fail("Could not fill down.");
    }
  }, [repaint, commit, flash]);

  const doFillRight = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const count = fillRight(book);
      if (count > 0) {
        repaint();
        commit();
        flash("Filled right");
      }
    } catch {
      fail("Could not fill right.");
    }
  }, [repaint, commit, flash]);

  const doAutoFit = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    const v = book.getSelectedView();
    const [, c1, , c2] = v.range;
    const left = Math.min(c1, c2);
    const right = Math.max(c1, c2);
    const multiCol = right > left;
    const startCol = multiCol ? left : 1;
    const endCol = multiCol ? right : Math.max(1, populatedCells(book, v.sheet, { maxRows: 500 }).maxCol);
    const fitted = autoFitColumns(book, v.sheet, startCol, endCol);
    if (fitted > 0) {
      repaint();
      commit();
      flash(`Auto-fitted ${fitted} ${fitted === 1 ? "column" : "columns"}`);
    }
  }, [repaint, commit, flash]);

  const doRemoveDuplicates = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const { removed, remaining } = removeDuplicates(book, sortHasHeader);
      if (removed === 0) {
        flash("No duplicate rows found");
        return;
      }
      repaint();
      commit();
      flash(`Removed ${removed} duplicate ${removed === 1 ? "row" : "rows"} (${remaining} remaining)`);
    } catch {
      fail("Could not remove duplicates.");
    }
  }, [sortHasHeader, repaint, commit, flash]);

  const doTrimWhitespace = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const count = trimWhitespace(book);
      if (count === 0) {
        flash("No extra whitespace found");
        return;
      }
      repaint();
      commit();
      flash(`Trimmed whitespace in ${count} ${count === 1 ? "cell" : "cells"}`);
    } catch (err) {
      fail(err instanceof Error ? err.message : "Could not trim whitespace.");
    }
  }, [repaint, commit, flash]);

  const doTranspose = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const ok = transposeSelection(book);
      if (!ok) {
        flash("Select multiple cells to transpose");
        return;
      }
      repaint();
      commit();
      flash("Selection transposed");
    } catch (err) {
      fail(err instanceof Error ? err.message : "Could not transpose selection.");
    }
  }, [repaint, commit, flash]);

  const doSplitColumns = useCallback(
    (delimiter: string) => {
      const book = modelRef.current;
      if (!book) return;
      try {
        const { rowsSplit, maxParts } = splitTextToColumns(book, delimiter);
        setSplitOpen(false);
        if (rowsSplit === 0) {
          flash("No cells contained that separator");
          return;
        }
        repaint();
        commit();
        flash(`Split ${rowsSplit} ${rowsSplit === 1 ? "row" : "rows"} into ${maxParts} columns`);
        focusSheet();
      } catch (err) {
        fail(err instanceof Error ? err.message : "Could not split text to columns.");
      }
    },
    [repaint, commit, flash, focusSheet],
  );

  return { insertTodayDate, pasteValuesOnly, handleSelectAll, insertCurrentTime, doFillDown, doFillRight, doAutoFit, doRemoveDuplicates, doTrimWhitespace, doTranspose, doSplitColumns };
}
