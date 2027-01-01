import { Model } from "@ironcalc/wasm-xlsx";
import { populatedCells } from "./workbook";
import { parseCSV } from "./grid";
import { restoreFit, applyFit } from "./sheet-fit";
import type { SheetFileInput } from "./sheet-context";

export function useSheetFileActions(ctx: SheetFileInput) {
  const { phone, model, fail, setMenu, setMobileView, setFit, fitRef, renaming, setRenaming, stage, modelRef, repaint, flash, commit, sheetIndex } = ctx;
  const importTable = async (file: File) => {
    try {
      const isXlsx = /\.xlsx$/i.test(file.name);
      const isCsvTsv = /\.(csv|tsv)$/i.test(file.name);
      if (!isXlsx && !isCsvTsv) throw Error("Choose a CSV, TSV, or XLSX file.");
      if (file.size > (isXlsx ? 10 : 2) * 1024 * 1024) throw Error(`Choose a file under ${isXlsx ? 10 : 2} MB.`);
      const book = modelRef.current;
      if (!book) return;

      if (isXlsx) {
        const imported = Model.fromXlsx(new Uint8Array(await file.arrayBuffer()), "Imported", "en", "UTC", "en");
        try {
          const srcSheets = imported.getWorksheetsProperties();
          let firstAdded = -1;
          book.pauseEvaluation();
          try {
            srcSheets.forEach((src, sIdx) => {
              const existing = book.getWorksheetsProperties().map((s) => s.name.toLowerCase());
              const base = src.name.replace(/[\\/\[\]:*?]/g, " ").trim().slice(0, 27) || "Imported";
              let name = base,
                suffix = 2;
              while (existing.includes(name.toLowerCase())) name = `${base.slice(0, 26)} (${suffix++})`;
              const destIdx = existing.length;
              if (firstAdded < 0) firstAdded = destIdx;
              book.newSheet();
              book.renameSheet(destIdx, name);
              const { entries } = populatedCells(imported, sIdx);
              for (const [r, c] of entries) {
                const content = imported.getCellContent(sIdx, r, c);
                if (content !== "") book.setUserInput(destIdx, r, c, content);
              }
            });
          } finally {
            book.resumeEvaluation();
          }
          book.evaluate();
          if (firstAdded >= 0) book.setSelectedSheet(firstAdded);
          repaint();
          commit();
          flash(`Imported ${srcSheets.length} ${srcSheets.length === 1 ? "sheet" : "sheets"} from ${file.name}`);
        } finally {
          imported.free();
        }
        return;
      }

      const rows = parseCSV(await file.text(), /\.tsv$/i.test(file.name) ? "\t" : ",");
      if (rows.reduce((n, row) => n + row.length, 0) > 100000 || rows.some((row) => row.length > 16384) || rows.length > 1048576)
        throw Error("This table is too large to import here.");
      const names = book.getWorksheetsProperties().map((s) => s.name.toLowerCase());
      const base = file.name.replace(/\.(csv|tsv)$/i, "").replace(/[\\/\[\]:*?]/g, " ").trim().slice(0, 27) || "Imported";
      let name = base,
        suffix = 2;
      while (names.includes(name.toLowerCase())) name = base + " (" + suffix++ + ")";
      const index = names.length;
      const previous = book.getSelectedSheet();
      book.newSheet();
      try {
        book.renameSheet(index, name);
        book.pauseEvaluation();
        try {
          rows.forEach((row, r) =>
            row.forEach((value, c) => {
              if (value !== "") {
                const literal = /^(?:0\d+|\d{16,})$/.test(value);
                book.setUserInput(index, r + 1, c + 1, literal ? "'" + value : value);
              }
            }),
          );
        } finally {
          book.resumeEvaluation();
        }
        book.evaluate();
        book.setSelectedSheet(index);
      } catch (err) {
        book.deleteSheet(index);
        book.setSelectedSheet(previous);
        throw err;
      }
      repaint();
      commit();
      flash("Table imported into " + name);
    } catch (err) {
      fail(err instanceof Error ? err.message : "Could not import the table.");
    }
  };

  const toggleFit = () => {
    const book = modelRef.current;
    if (!book) return;
    if (fitRef.current) {
      restoreFit(book, fitRef.current);
      fitRef.current = null;
      setFit(false);
      repaint();
      flash("Original column widths restored");
      setMenu(null);
      return;
    }
    const { maxCol } = populatedCells(book, sheetIndex, { maxRows: 400 });
    const lastCol = Math.min(16, Math.max(1, maxCol || 1));
    const width = stage.current?.querySelector<HTMLElement>(".sheet-canvas")?.clientWidth ?? window.innerWidth;
    const target = Math.floor((width - 54) / lastCol);
    if (phone && target < 72) {
      flash("Too many columns to fit readably — opened Records view");
      setMobileView("records");
      setFit(false);
      setMenu(null);
      return;
    }
    const widths = Array.from({ length: lastCol }, (_, i) => {
      try {
        return book.getColumnWidth(sheetIndex, i + 1);
      } catch {
        return 100;
      }
    });
    const state = { sheet: sheetIndex, lastCol, widths, target: Math.max(56, Math.min(180, target)) };
    fitRef.current = state;
    applyFit(book, state);
    setFit(true);
    flash(`Fitted ${lastCol} ${lastCol === 1 ? "column" : "columns"} to the screen`);
    repaint();
    setMenu(null);
  };

  const renameSheet = () => {
    if (!renaming) return;
    const name = renaming.value.trim();
    if (!name) return;
    try {
      model.renameSheet(renaming.index, name);
      setRenaming(null);
      repaint();
      commit();
    } catch (e) {
      fail(e instanceof Error ? e.message : "That sheet name can't be used.");
    }
  };

  const setFreezeRows = (count: number) => {
    try {
      model.setFrozenRowsCount(sheetIndex, count);
      repaint();
      commit();
    } catch {
      /* ignore */
    }
    setMenu(null);
  };

  const setFreezeCols = (count: number) => {
    try {
      model.setFrozenColumnsCount(sheetIndex, count);
      repaint();
      commit();
    } catch {
      /* ignore */
    }
    setMenu(null);
  };
  return { importTable, toggleFit, renameSheet, setFreezeRows, setFreezeCols };
}
