import { useCallback, useEffect } from "react";
import { animateSortedRows, sheetSelectionMotion } from "./product-motion";
import { addView, dataRegionBounds, sheetValues, sortRangeInPlace } from "./workbook";
import { csv } from "./grid";
import { populatedBlock, readSelection, selectionFromRange } from "./viz";
import { download } from "./storage";
import { downloadSelection } from "./sheet-format";
import { restoreFit, applyFit } from "./sheet-fit";
import type { SheetWorkbookInput } from "./sheet-context";
import type { ExportFormat, SheetsApi } from "./Sheets";

export function useSheetWorkbookActions(ctx: SheetWorkbookInput, register: ((api: SheetsApi | null) => void) | undefined) {
  const { dataName, fail, sortHasHeader, setViz, fitRef, stage, modelRef, repaint, flash, commit } = ctx;
  const exportFile = useCallback(
    (format: ExportFormat) => {
      const book = modelRef.current;
      if (!book) return;
      if (format === "png" || format === "selection-csv") return void downloadSelection(book, format, fail);
      try {
        if (format === "xlsx") {
          const f = fitRef.current;
          if (f) restoreFit(book, f);
          let bytes: Uint8Array;
          try {
            bytes = book.toXlsx();
          } finally {
            if (f) applyFit(book, f);
          }
          download(dataName + ".xlsx", new Blob([new Uint8Array(bytes)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
        } else {
          const sheet = book.getSelectedSheet();
          download(book.getWorksheetsProperties()[sheet].name + ".csv", new Blob([csv(sheetValues(book, sheet))], { type: "text/csv" }));
        }
        flash(format === "xlsx" ? "XLSX downloaded" : "CSV downloaded");
      } catch {
        fail("Could not export this workbook. Try a smaller range or another format.");
      }
    },
    [dataName, flash],
  );

  const doView = useCallback(
    (action: "ascending" | "descending" | "matching") => {
      const book = modelRef.current;
      if (!book) return;
      try {
        addView(book, action);
        repaint();
        fail("");
        flash("Linked sheet created");
        commit();
      } catch (err) {
        fail(err instanceof Error ? err.message : "Could not create the linked sheet.");
      }
    },
    [commit, flash, repaint],
  );

  const doSortInPlace = useCallback(
    (ascending: boolean) => {
      const book = modelRef.current;
      if (!book) return;
      const v = book.getSelectedView();
      const [r1, c1, r2, c2] = v.range;
      let top = Math.min(r1, r2),
        bottom = Math.max(r1, r2),
        left = Math.min(c1, c2),
        right = Math.max(c1, c2);
      if (top === bottom) {
        const region = dataRegionBounds(book, v.sheet, v.row, v.column);
        if (!region || region.top === region.bottom) {
          fail("Select a range with at least two rows to sort.");
          return;
        }
        ({ top, bottom, left, right } = region);
      }
      try {
        const sourceRows = r1 !== r2 && bottom - top < 24 && document.documentElement.dataset.motion === "full" ? [] as number[] : undefined;
        const ok = sortRangeInPlace(book, v.sheet, top, left, bottom, right, v.column, ascending, sortHasHeader, sourceRows);
        if (!ok) {
          fail("Need at least two data rows to sort.");
          return;
        }
        // The canvas still displays the previous order until repaint.
        const moved = sourceRows && animateSortedRows(stage.current, sourceRows, sortHasHeader,
          index => book.getRowHeight(v.sheet, top + index));
        repaint();
        commit();
        if (!moved) sheetSelectionMotion(stage.current, "sort");
        flash(ascending ? "Sorted A → Z" : "Sorted Z → A");
      } catch {
        fail("Could not sort this range.");
      }
    },
    [sortHasHeader, repaint, commit, flash],
  );

  const openVisualize = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    let sel = readSelection(book);
    if (!sel) return;
    let suggested = false;
    if (sel.single) {
      const block = populatedBlock(book, sel.sheet, sel.top, sel.left);
      if (block && (block.right > block.left || block.bottom > block.top)) {
        const whole = selectionFromRange(book, sel.sheet, block.top, block.left, block.bottom, block.right);
        if (whole) {
          sel = whole;
          suggested = true;
        }
      }
    }
    setViz({ sel, suggested });

  }, []);

  const addSheet = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    const names = book.getWorksheetsProperties().map((s) => s.name);
    book.newSheet();
    const idx = names.length;
    let name = `Sheet ${idx + 1}`;
    let n = 2;
    while (names.includes(name)) name = `Sheet ${idx + 1} (${n++})`;
    book.renameSheet(idx, name);
    book.setSelectedSheet(idx);
    repaint();
    commit();
  }, [commit, repaint]);

  useEffect(() => {
    if (!register) return;
    register({ exportFile, addView: doView, openVisualize, newSheet: addSheet });
    return () => register(null);
  }, [register, exportFile, doView, openVisualize, addSheet]);
  return { exportFile, doView, doSortInPlace, openVisualize, addSheet };
}
