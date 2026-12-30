import init, { Model } from "@ironcalc/wasm-xlsx";
import { col, csv, insert, parseCSV, position, type Cells, type Tab } from "./grid.ts";

export type WorkbookData = { ironcalc?: string; tabs?: Tab[] };
let ready: ReturnType<typeof init> | undefined;
export function initialize() {
  return (ready ??= init().catch((error) => {
    ready = undefined;
    throw error;
  }));
}

export function encode(model: Model) {
  const bytes = model.toBytes();
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 32768) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
  return btoa(chunks.join(""));
}

export function openWorkbook(data: WorkbookData) {
  if (data.ironcalc !== undefined)
    return Model.fromBytes(
      Uint8Array.from(atob(data.ironcalc), (c) => c.charCodeAt(0)),
      "en",
    );
  if (!data.tabs?.length) throw Error("Missing workbook data");
  const model = new Model("Workbook", "en", "UTC", "en");
  try {
    const tabs = data.tabs;
    model.pauseEvaluation();
    for (let i = 1; i < tabs.length; i++) model.newSheet();
    // Reserve all names before resolving formulas, including references to later sheets.
    const prefix = crypto.randomUUID().slice(0, 12);
    tabs.forEach((_, i) => model.renameSheet(i, prefix + "_" + i));
    tabs.forEach((tab, i) => model.renameSheet(i, tab.name));
    tabs.forEach((tab, i) => {
      for (const [address, value] of Object.entries(tab.cells)) {
        const [x, y] = position(address);
        // Keep leading zeroes in identifiers and avoid rounding long digit strings.
        const literal = /^(?:0\d+|\d{16,})$/.test(value);
        model.setUserInput(i, y + 1, x + 1, literal ? "'" + value : value);
      }
    });
    model.setSelectedSheet(0);
    model.resumeEvaluation();
    model.evaluate();
    // Reopen without import undo entries or a pending change queue.
    return Model.fromBytes(model.toBytes(), "en");
  } finally {
    model.free();
  }
}

export async function importWorkbook(file?: File) {
  await initialize();
  let model: Model;
  if (!file) model = openWorkbook({ tabs: [{ name: "Sheet 1", cells: {} }] });
  else if (/\.xlsx$/i.test(file.name)) {
    model = Model.fromXlsx(new Uint8Array(await file.arrayBuffer()), "Workbook", "en", "UTC", "en");
  } else if (/\.ods$/i.test(file.name)) {
    const { parseOds } = await import("./ods.ts");
    model = openWorkbook({ tabs: parseOds(new Uint8Array(await file.arrayBuffer())) });
  } else if (/\.(csv|tsv)$/i.test(file.name)) {
    const rows = parseCSV(await file.text(), /\.tsv$/i.test(file.name) ? "\t" : ",");
    if (rows.reduce((n, row) => n + row.length, 0) > 100000 || rows.some((row) => row.length > 16384) || rows.length > 1048576)
      throw Error("This table contains too many cells to import.");
    model = openWorkbook({ tabs: [{ name: "Sheet 1", cells: insert({}, rows) }] });
  } else throw Error("Choose an XLSX, ODS, CSV or TSV spreadsheet.");
  try {
    return encode(model);
  } finally {
    model.free();
  }
}

/** The first rows and columns of the active sheet formatted as text, plus its rough extent. */
export async function workbookPreview(data: WorkbookData, maxRows = 7, maxCols = 8) {
  await initialize();
  const model = openWorkbook(data);
  try {
    const sheet = model.getSelectedSheet();
    const rows: string[][] = [];
    let cols = 1;
    let lastRow = 1;
    for (let r = 1; r <= 60; r++) {
      const withData = Array.from(model.getColumnsWithData(sheet, r));
      if (withData.length) lastRow = r;
      if (r <= maxRows) {
        cols = Math.max(cols, ...withData);
        const row: string[] = [];
        for (let c = 1; c <= maxCols; c++) row.push(model.getFormattedCellValue(sheet, r, c));
        rows.push(row);
      }
    }
    return { rows, totalRows: lastRow, totalCols: cols, sheets: model.getWorksheetsProperties().map((s) => s.name) };
  } finally {
    model.free();
  }
}

const MAX_SHEET_ROW = 1048576;
const MAX_SHEET_COL = 16384;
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

export async function exportWorkbook(data: WorkbookData) {
  await initialize();
  const model = openWorkbook(data);
  try {
    return {
      xlsx: model.toXlsx(),
      sheets: model.getWorksheetsProperties().map(({ name }, i) => ({ name, csv: csv(sheetValues(model, i)) })),
    };
  } finally {
    model.free();
  }
}

function uniqueSheetName(existing: string[], base: string): string {
  const lower = new Set(existing.map((n) => n.toLowerCase()));
  const clean = base.replace(/[\\/\[\]:*?]/g, " ").trim().slice(0, 31) || "View";
  if (!lower.has(clean.toLowerCase())) return clean;
  for (let i = 2; i < 1000; i++) {
    const suffix = ` (${i})`;
    const candidate = clean.slice(0, 31 - suffix.length) + suffix;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return clean;
}

function looksLikeHeaderRow(model: Model, sheet: number, first: number, last: number, left: number, right: number): boolean {
  if (last - first < 2) return false;
  let firstText = 0;
  let firstNonEmpty = 0;
  let bodyNumbers = 0;
  let bodyText = 0;
  const checkRows = Math.min(last, first + 5);
  for (let c = left; c <= right; c++) {
    const txt = model.getFormattedCellValue(sheet, first, c).trim();
    if (!txt) continue;
    firstNonEmpty++;
    const t = model.getCellType(sheet, first, c);
    if (t === 2) firstText++;
    for (let r = first + 1; r <= checkRows; r++) {
      const bt = model.getCellType(sheet, r, c);
      if (bt === 1) bodyNumbers++;
      else if (bt === 2 && model.getFormattedCellValue(sheet, r, c).trim()) bodyText++;
    }
  }
  // All non-empty cells in the first row are text, and there are numeric values below (or distinct data rows).
  return firstNonEmpty > 0 && firstText === firstNonEmpty && (bodyNumbers > 0 || (bodyText > 0 && firstNonEmpty >= 2));
}

// Use native dynamic arrays so the result tracks edits and source rows stay intact.
export function addView(
  model: Model,
  action: "ascending" | "descending" | "matching",
  options?: { hasHeader?: boolean },
) {
  const {
    sheet,
    row,
    column,
    range: [r1, c1, r2, c2],
  } = model.getSelectedView();
  const first = Math.min(r1, r2),
    last = Math.max(r1, r2);
  const left = Math.min(c1, c2),
    right = Math.max(c1, c2);
  if (first === last || (last - first + 1) * (right - left + 1) > 300000)
    throw Error("Select at least two rows and up to 300,000 cells.");
  const sheets = model.getWorksheetsProperties();
  const sourceName = sheets[sheet].name;
  const source = "'" + sourceName.replaceAll("'", "''") + "'!";
  const hasHeader = options?.hasHeader ?? looksLikeHeaderRow(model, sheet, first, last, left, right);
  const dataFirst = hasHeader ? first + 1 : first;
  const ref = source + col(left - 1) + dataFirst + ":" + col(right - 1) + last;
  const key = col(column - 1);
  const formula =
    action === "matching"
      ? `=FILTER(${ref},${source}${key}${dataFirst}:${key}${last}=${source}${key}${row},"No matches")`
      : `=SORT(${ref},${column - left + 1},${action === "ascending" ? 1 : -1})`;
  const label = action === "ascending" ? "A–Z" : action === "descending" ? "Z–A" : "filtered";
  const newName = uniqueSheetName(sheets.map((s) => s.name), `${sourceName} (${label})`);
  const targetSheet = sheets.length;
  model.newSheet();
  model.renameSheet(targetSheet, newName);
  model.setSelectedSheet(targetSheet);
  if (hasHeader) {
    for (let c = left; c <= right; c++) {
      model.setUserInput(targetSheet, 1, c - left + 1, `=${source}${col(c - 1)}${first}`);
    }
    model.setUserInput(targetSheet, 2, 1, formula);
  } else {
    model.setUserInput(targetSheet, 1, 1, formula);
  }
  model.setSelectedCell(1, 1);
}

/**
 * Sort a rectangular range in place by `sortColumn` (1-indexed), optionally pinning the first row as a header.
 * Preserves formulas/raw values, cell styles, and keeps blank sort keys at the bottom.
 */
export function sortRangeInPlace(
  model: Model,
  sheet: number,
  top: number,
  left: number,
  bottom: number,
  right: number,
  sortColumn: number,
  ascending: boolean,
  hasHeader: boolean,
): boolean {
  const startRow = hasHeader ? top + 1 : top;
  if (startRow >= bottom || sortColumn < left || sortColumn > right) return false;
  const rowCount = bottom - startRow + 1;
  const colCount = right - left + 1;

  type CellSnap = { content: string; formatted: string; type: number; style: ReturnType<Model["getCellStyle"]>["style"] };
  const rows: { keyFormatted: string; keyType: number; keyNum: number; cells: CellSnap[] }[] = [];
  for (let r = startRow; r <= bottom; r++) {
    const cells: CellSnap[] = [];
    for (let c = left; c <= right; c++) {
      cells.push({
        content: model.getCellContent(sheet, r, c),
        formatted: model.getFormattedCellValue(sheet, r, c),
        type: model.getCellType(sheet, r, c),
        style: model.getCellStyle(sheet, r, c).style,
      });
    }
    const keyCell = cells[sortColumn - left];
    const parsedNum = keyCell.type === 1 ? Number(keyCell.content) : NaN;
    rows.push({
      keyFormatted: keyCell.formatted,
      keyType: keyCell.type,
      keyNum: Number.isFinite(parsedNum) ? parsedNum : Number(keyCell.formatted.replace(/[$,%\s]/g, "")),
      cells,
    });
  }

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  rows.sort((a, b) => {
    const aEmpty = a.keyFormatted.trim() === "";
    const bEmpty = b.keyFormatted.trim() === "";
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    const aIsNum = a.keyType === 1 && Number.isFinite(a.keyNum);
    const bIsNum = b.keyType === 1 && Number.isFinite(b.keyNum);
    let cmp: number;
    if (aIsNum && bIsNum) cmp = a.keyNum - b.keyNum;
    else cmp = collator.compare(a.keyFormatted, b.keyFormatted);
    return ascending ? cmp : -cmp;
  });

  const prevView = model.getSelectedView();
  const [prevR1, prevC1, prevR2, prevC2] = prevView.range;
  const sortedStyles = rows.map((row) => row.cells.map((cell) => cell.style));

  model.pauseEvaluation();
  try {
    for (let i = 0; i < rowCount; i++) {
      const r = startRow + i;
      for (let j = 0; j < colCount; j++) {
        const c = left + j;
        const snap = rows[i].cells[j];
        const value = snap.content;
        if (value === "") model.rangeClearContents(sheet, r, c, r, c);
        else model.setUserInput(sheet, r, c, value);
      }
    }
    model.setSelectedSheet(sheet);
    model.setSelectedCell(startRow, left);
    model.setSelectedRange(startRow, left, bottom, right);
    model.onPasteStyles(sortedStyles);
  } finally {
    model.setSelectedSheet(prevView.sheet);
    model.setSelectedCell(prevView.row, prevView.column);
    model.setSelectedRange(prevR1, prevC1, prevR2, prevC2);
    model.resumeEvaluation();
  }
  model.evaluate();
  return true;
}

/**
 * Find the contiguous populated data region surrounding (anchorRow, anchorColumn)
 * for Ctrl/Cmd+A (Google Sheets style: first press selects current region, second press selects sheet).
 */
export function dataRegionBounds(
  model: Pick<Model, "getFormattedCellValue" | "getColumnsWithData" | "getRowsWithData">,
  sheet: number,
  anchorRow: number,
  anchorColumn: number,
): { top: number; left: number; bottom: number; right: number } | null {
  const filled = (r: number, c: number) =>
    r >= 1 && r <= MAX_SHEET_ROW && c >= 1 && c <= MAX_SHEET_COL && model.getFormattedCellValue(sheet, r, c).trim() !== "";

  // Check anchor or adjacent cell first
  let r0 = anchorRow;
  let c0 = anchorColumn;
  if (!filled(r0, c0)) {
    const neighbors: [number, number][] = [[r0 - 1, c0], [r0 + 1, c0], [r0, c0 - 1], [r0, c0 + 1]];
    const hit = neighbors.find(([nr, nc]) => filled(nr, nc));
    if (!hit) {
      // Fall back to used sheet bounds if cursor is in empty space
      const { maxRow, maxCol } = populatedCells(model, sheet);
      return maxRow > 0 && maxCol > 0 ? { top: 1, left: 1, bottom: maxRow, right: maxCol } : null;
    }
    [r0, c0] = hit;
  }

  let top = r0, bottom = r0, left = c0, right = c0;
  // Expand bounding box iteratively until no adjacent border cells have data (capped for safety).
  let expanded = true;
  let steps = 0;
  while (expanded && steps < 200) {
    expanded = false;
    steps++;
    if (top > 1) {
      for (let c = Math.max(1, left - 1); c <= Math.min(MAX_SHEET_COL, right + 1); c++) {
        if (filled(top - 1, c)) { top--; expanded = true; break; }
      }
    }
    if (bottom < MAX_SHEET_ROW) {
      for (let c = Math.max(1, left - 1); c <= Math.min(MAX_SHEET_COL, right + 1); c++) {
        if (filled(bottom + 1, c)) { bottom++; expanded = true; break; }
      }
    }
    if (left > 1) {
      for (let r = Math.max(1, top - 1); r <= Math.min(MAX_SHEET_ROW, bottom + 1); r++) {
        if (filled(r, left - 1)) { left--; expanded = true; break; }
      }
    }
    if (right < MAX_SHEET_COL) {
      for (let r = Math.max(1, top - 1); r <= Math.min(MAX_SHEET_ROW, bottom + 1); r++) {
        if (filled(r, right + 1)) { right++; expanded = true; break; }
      }
    }
    if ((bottom - top + 1) * (right - left + 1) > 50000) break;
  }
  return { top, left, bottom, right };
}
