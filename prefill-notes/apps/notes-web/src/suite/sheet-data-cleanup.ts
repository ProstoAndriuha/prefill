import type { Model } from "@ironcalc/wasm-xlsx";

import { dataRegionBounds } from "./workbook.ts";

import { MAX_ROW, MAX_COL, selectedBounds } from "./sheet-selection-fill.ts";
export function removeDuplicates(model: Model, hasHeader = true): { removed: number; remaining: number } {
  let { sheet, row, column, top, bottom, left, right } = selectedBounds(model);
  if (top === bottom && left === right) {
    const region = dataRegionBounds(model, sheet, row, column);
    if (!region) return { removed: 0, remaining: 0 };
    ({ top, bottom, left, right } = region);
  }
  const startRow = hasHeader ? top + 1 : top;
  if (startRow >= bottom) return { removed: 0, remaining: Math.max(0, bottom - startRow + 1) };

  const seen = new Set<string>();
  const kept: string[][] = [];
  let removed = 0;

  for (let r = startRow; r <= bottom; r++) {
    const keyParts: string[] = [];
    const rawRow: string[] = [];
    let allBlank = true;
    for (let c = left; c <= right; c++) {
      const formatted = model.getFormattedCellValue(sheet, r, c);
      const content = model.getCellContent(sheet, r, c);
      if (formatted.trim() !== "" || content.trim() !== "") allBlank = false;
      keyParts.push(formatted);
      rawRow.push(content);
    }
    if (allBlank) {
      kept.push(rawRow);
      continue;
    }
    const key = JSON.stringify(keyParts);
    if (seen.has(key)) {
      removed++;
    } else {
      seen.add(key);
      kept.push(rawRow);
    }
  }

  if (removed === 0) return { removed: 0, remaining: kept.length };

  model.pauseEvaluation();
  try {
    for (let i = 0; i < kept.length; i++) {
      const r = startRow + i;
      for (let j = 0; j < right - left + 1; j++) {
        const c = left + j;
        const val = kept[i][j];
        if (val === "") model.rangeClearContents(sheet, r, c, r, c);
        else model.setUserInput(sheet, r, c, val);
      }
    }
    const clearStart = startRow + kept.length;
    if (clearStart <= bottom) {
      model.rangeClearContents(sheet, clearStart, left, bottom, right);
    }
  } finally {
    model.resumeEvaluation();
  }
  model.evaluate();
  return { removed, remaining: kept.length };
}

/**
 * Trim leading/trailing whitespace and collapse repeated spaces in non-formula text cells in the selection.
 */
export function trimWhitespace(model: Model): number {
  const { sheet, top, bottom, left, right } = selectedBounds(model);
  if ((bottom - top + 1) * (right - left + 1) > 100000) {
    throw Error("Select up to 100,000 cells to trim whitespace.");
  }
  let changed = 0;
  model.pauseEvaluation();
  try {
    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        const raw = model.getCellContent(sheet, r, c);
        if (!raw || raw.startsWith("=")) continue;
        const trimmed = raw.trim().replace(/[ \t]{2,}/g, " ");
        if (trimmed !== raw) {
          model.setUserInput(sheet, r, c, trimmed);
          changed++;
        }
      }
    }
  } finally {
    model.resumeEvaluation();
  }
  if (changed > 0) model.evaluate();
  return changed;
}

/**
 * Split text in the leftmost column of the selection across adjacent columns by a delimiter.
 */
export function splitTextToColumns(model: Model, delimiter: string): { rowsSplit: number; maxParts: number } {
  if (!delimiter) throw Error("Choose a delimiter.");
  const { sheet, top, bottom, left } = selectedBounds(model);
  if (bottom - top + 1 > 50000) throw Error("Select up to 50,000 rows to split.");

  let rowsSplit = 0;
  let maxParts = 1;
  model.pauseEvaluation();
  try {
    for (let r = top; r <= bottom; r++) {
      const text = model.getFormattedCellValue(sheet, r, left);
      if (!text || !text.includes(delimiter)) continue;
      const parts = text.split(delimiter).map((p) => p.trim());
      if (parts.length <= 1) continue;
      rowsSplit++;
      if (parts.length > maxParts) maxParts = parts.length;
      for (let i = 0; i < parts.length && left + i <= MAX_COL; i++) {
        const val = parts[i];
        if (val === "") model.rangeClearContents(sheet, r, left + i, r, left + i);
        else model.setUserInput(sheet, r, left + i, val);
      }
    }
  } finally {
    model.resumeEvaluation();
  }
  if (rowsSplit > 0) {
    model.evaluate();
    model.setSelectedRange(top, left, bottom, Math.min(MAX_COL, left + maxParts - 1));
  }
  return { rowsSplit, maxParts };
}

/**
 * Transpose the selected rectangular range in place (rows ↔ columns).
 */
export function transposeSelection(model: Model): boolean {
  const { sheet, top, bottom, left, right } = selectedBounds(model);
  const rows = bottom - top + 1;
  const cols = right - left + 1;
  if (rows === 1 && cols === 1) return false;
  if (rows * cols > 50000) throw Error("Select up to 50,000 cells to transpose.");
  if (top + cols - 1 > MAX_ROW || left + rows - 1 > MAX_COL) throw Error("Transposed range exceeds sheet bounds.");

  const grid: string[][] = [];
  for (let r = top; r <= bottom; r++) {
    const rowVals: string[] = [];
    for (let c = left; c <= right; c++) {
      rowVals.push(model.getCellContent(sheet, r, c));
    }
    grid.push(rowVals);
  }

  model.pauseEvaluation();
  try {
    model.rangeClearContents(sheet, top, left, bottom, right);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const val = grid[r][c];
        if (val !== "") {
          model.setUserInput(sheet, top + c, left + r, val);
        }
      }
    }
  } finally {
    model.resumeEvaluation();
  }
  model.evaluate();
  model.setSelectedCell(top, left);
  model.setSelectedRange(top, left, top + cols - 1, left + rows - 1);
  return true;
}
