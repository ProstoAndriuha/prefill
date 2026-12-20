import type { Model } from "@ironcalc/wasm-xlsx";
import { col } from "./grid.ts";

/** The largest selection a chart will read; above it the panel explains the size instead of sampling. */
export const MAX_CHART_CELLS = 2000;

export interface ChartRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
  /** Every cell the rectangle names, including cells beyond the chart cap. */
  total: number;
  /** True when the rectangle is larger than a chart may read; `cells` is then left empty. */
  tooLarge: boolean;
}

/** The rectangle a selection covers, and whether a chart may read all of it. */
export function chartRange(top: number, left: number, bottom: number, right: number): ChartRange {
  const total = (bottom - top + 1) * (right - left + 1);
  return { top, left, bottom, right, total, tooLarge: total > MAX_CHART_CELLS };
}

function numOf(text: string): number | null {
  const t = text.trim();
  if (!t || /^[A-Za-z#]+$/.test(t)) return null;
  const n = Number(t.replace(/[^0-9.eE+-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

export type Selection = ChartRange & {
  sheet: number;
  cells: { r: number; c: number; text: string; value: number | null }[];
  single: boolean;
};

export function readSelection(model: Model): Selection | null {
  try {
    const { sheet, range: [r1, c1, r2, c2] } = model.getSelectedView();
    return selectionFromRange(model, sheet, Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2));
  } catch {
    return null;
  }
}

export function selectionFromRange(model: Model, sheet: number, top: number, left: number, bottom: number, right: number): Selection | null {
  try {
    const range = chartRange(top, left, bottom, right);
    const cells: Selection["cells"] = [];
    if (!range.tooLarge)
      for (let r = top; r <= bottom; r++)
        for (let c = left; c <= right; c++) {
          const text = model.getFormattedCellValue(sheet, r, c);
          // IronCalc reports the Excel TYPE() code of the result, including for formulas.
          const value = model.getCellType(sheet, r, c) === 1 ? numOf(text) : null;
          cells.push({ r, c, text, value });
        }
    return { sheet, ...range, cells, single: top === bottom && left === right };
  } catch {
    return null;
  }
}

type VizData = { labels: string[]; values: number[]; series: { name: string; values: number[] }[]; texts: string[]; hasHeader: boolean };

export function vizFrom(sel: Selection): VizData {
  const cols = sel.right - sel.left + 1;
  const rows = Math.ceil(sel.cells.length / cols);
  const grid = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => sel.cells[r * cols + c]));
  // A header row is one whose cells are mostly text while the rows below are mostly numbers.
  const rowHasNumbers = (r: number) => grid[r].slice(1).some((x) => x.value !== null);
  const hasHeader = rows > 1 && grid[0].slice(1).some((x) => x.value === null && x.text.trim() !== "") && Array.from({ length: rows - 1 }, (_, i) => rowHasNumbers(i + 1)).some(Boolean);
  const body = grid.slice(hasHeader ? 1 : 0);
  // The first column is the label column only when it holds words rather than numbers.
  const hasLabelCol = body.some((row) => row[0] && row[0].value === null && row[0].text.trim() !== "");
  // Series: every numeric column (after the label column, when there is one).
  const series: { name: string; values: number[] }[] = [];
  for (let c = hasLabelCol ? 1 : 0; c < cols; c++) {
    const values = body.map((row) => row[c]?.value).filter((v): v is number => v !== null && v !== undefined);
    if (values.length) series.push({ name: hasHeader ? grid[0][c].text || `Column ${col(sel.left + c - 1)}` : `Column ${col(sel.left + c - 1)}`, values: body.map((row) => row[c]?.value ?? 0) });
  }
  return {
    labels: body.map((row, i) => (hasLabelCol ? row[0]?.text || `Row ${i + 1}` : `Row ${i + 1}`)),
    values: series[0]?.values ?? [],
    series,
    texts: body.map((row) => row[1]?.text || row[0]?.text || ""),
    hasHeader,
  };
}

const MAX_SHEET_ROW = 1048576;
const MAX_SHEET_COLUMN = 16384;

/** Follow populated neighbors from the anchor until the full bounds are known or exceed the chart cap. */
export function populatedBlock(
  model: { getFormattedCellValue(sheet: number, row: number, column: number): string },
  sheet: number,
  anchorRow: number,
  anchorColumn: number,
): ChartRange | null {
  let top = anchorRow, bottom = anchorRow, left = anchorColumn, right = anchorColumn;
  const pending: [number, number][] = [[anchorRow, anchorColumn]];
  const visited = new Map<number, boolean>();
  const key = (row: number, column: number) => (row - 1) * MAX_SHEET_COLUMN + column;
  const neighbors = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const hasData = (row: number, column: number) => model.getFormattedCellValue(sheet, row, column).trim() !== "";

  try {
    for (let i = 0; i < pending.length; i++) {
      const [row, column] = pending[i];
      if (row < 1 || column < 1 || row > MAX_SHEET_ROW || column > MAX_SHEET_COLUMN || visited.has(key(row, column))) continue;
      const occupied = hasData(row, column);
      visited.set(key(row, column), occupied);
      if (!occupied) continue;

      top = Math.min(top, row);
      bottom = Math.max(bottom, row);
      left = Math.min(left, column);
      right = Math.max(right, column);
      const range = chartRange(top, left, bottom, right);
      if (range.tooLarge) return range; // Proven too large; do not use these partial bounds as a chart.
      for (const [dr, dc] of neighbors) pending.push([row + dr, column + dc]);
    }
    if (!visited.get(key(anchorRow, anchorColumn))) return null;
    // The chart reads a rectangle. Do not pull unrelated cells inside an irregular outline into it.
    for (let row = top; row <= bottom; row++)
      for (let column = left; column <= right; column++)
        if (!visited.has(key(row, column)) && hasData(row, column)) return null;
    return chartRange(top, left, bottom, right);
  } catch {
    return null; // A failed read cannot prove the suggestion is complete.
  }
}
