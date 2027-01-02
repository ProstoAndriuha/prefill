import { Model } from "@ironcalc/wasm-xlsx";
import { col, type Cells } from "./grid.ts";

export const MAX_SHEET_ROW = 1048576;
export const MAX_SHEET_COL = 16384;
const PROBE_COLUMNS = 52; // A..AZ covers typical sheets and finds deep rows instantly.
const BASE_ROW_SCAN = 2000;

/**
 * Collect populated (row, column) coordinates on a sheet without blindly scanning 1..1,048,576.
 * Probes columns A..AZ via `getRowsWithData` (fast in Rust/WASM for sparse sheets) to discover
 * deep rows, then sweeps rows 1..maxBound via `getColumnsWithData` (O(1) row-major lookup)
 * and checks any newly discovered far-right columns (> AZ) for deeper rows.
 */
export function populatedCells(
  model: Pick<Model, "getColumnsWithData" | "getRowsWithData">,
  sheet: number,
  options?: { maxRows?: number },
): { maxRow: number; maxCol: number; entries: [number, number][] } {
  const rowCap = options?.maxRows ? Math.min(MAX_SHEET_ROW, options.maxRows) : MAX_SHEET_ROW;
  const rowMap = new Map<number, Set<number>>();
  let maxRow = 0;
  let maxCol = 0;
  const probedCols = new Set<number>();

  const record = (row: number, column: number) => {
    if (row < 1 || row > rowCap || column < 1 || column > MAX_SHEET_COL) return;
    let cols = rowMap.get(row);
    if (!cols) {
      cols = new Set();
      rowMap.set(row, cols);
    }
    cols.add(column);
    if (row > maxRow) maxRow = row;
    if (column > maxCol) maxCol = column;
  };

  // Pass 1: probe A..AZ using column lookup to detect any deep rows without a 1M loop.
  for (let c = 1; c <= PROBE_COLUMNS; c++) {
    probedCols.add(c);
    const rs = model.getRowsWithData(sheet, c);
    for (let i = 0; i < rs.length; i++) record(rs[i], c);
  }

  // Pass 2: sweep rows 1..scanLimit using O(1) row lookup to catch wide columns and dense sheets.
  const scanLimit = Math.min(rowCap, Math.max(BASE_ROW_SCAN, maxRow));
  const farCols = new Set<number>();
  for (let r = 1; r <= scanLimit; r++) {
    const cs = model.getColumnsWithData(sheet, r);
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      record(r, c);
      if (!probedCols.has(c)) farCols.add(c);
    }
  }

  // Pass 3: if any far-right column (> AZ) appeared in rows 1..scanLimit, discover its deeper rows too.
  for (const c of farCols) {
    probedCols.add(c);
    const rs = model.getRowsWithData(sheet, c);
    for (let i = 0; i < rs.length; i++) record(rs[i], c);
  }

  const sortedRows = Array.from(rowMap.keys()).sort((a, b) => a - b);
  const entries: [number, number][] = [];
  for (const r of sortedRows) {
    const sortedCols = Array.from(rowMap.get(r)!).sort((a, b) => a - b);
    for (const c of sortedCols) entries.push([r, c]);
  }
  return { maxRow, maxCol, entries };
}

// Read formatted values for populated cells using bounded discovery (never loops 1..1,048,576).
export function sheetValues(model: Model, sheet: number, options?: { maxRows?: number }) {
  const values: Cells = {};
  const { entries } = populatedCells(model, sheet, options);
  for (const [row, column] of entries) {
    values[col(column - 1) + row] = model.getFormattedCellValue(sheet, row, column);
  }
  return values;
}
