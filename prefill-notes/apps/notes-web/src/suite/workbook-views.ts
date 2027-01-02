import { Model } from "@ironcalc/wasm-xlsx";
import { col, csv } from "./grid.ts";

import { type WorkbookData, initialize, openWorkbook } from "./workbook-file.ts";
import { sheetValues } from "./workbook-regions.ts";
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
  sourceRows?: number[],
): boolean {
  const startRow = hasHeader ? top + 1 : top;
  if (startRow >= bottom || sortColumn < left || sortColumn > right) return false;
  const rowCount = bottom - startRow + 1;
  const colCount = right - left + 1;

  type CellSnap = { content: string; formatted: string; type: number; style: ReturnType<Model["getCellStyle"]>["style"] };
  const rows: { source: number; keyFormatted: string; keyType: number; keyNum: number; cells: CellSnap[] }[] = [];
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
      source: r - startRow,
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
  if (sourceRows) for (const row of rows) sourceRows.push(row.source);
  return true;
}

/**
 * Find the contiguous populated data region surrounding (anchorRow, anchorColumn)
 * for Ctrl/Cmd+A (Google Sheets style: first press selects current region, second press selects sheet).
 */
