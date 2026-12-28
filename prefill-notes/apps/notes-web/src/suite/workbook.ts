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

export function toggleFreeze(model: Model, axis: "row" | "column") {
  const sheet = model.getSelectedSheet();
  if (axis === "row") model.setFrozenRowsCount(sheet, model.getFrozenRowsCount(sheet) ? 0 : 1);
  else model.setFrozenColumnsCount(sheet, model.getFrozenColumnsCount(sheet) ? 0 : 1);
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

// Iterate sparse rows so a far-right cell cannot force allocation of a dense workbook.
export function sheetValues(model: Model, sheet: number) {
  const values: Cells = {};
  for (let row = 1; row <= 1048576; row++) {
    for (const column of model.getColumnsWithData(sheet, row)) {
      values[col(column - 1) + row] = model.getFormattedCellValue(sheet, row, column);
    }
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

// Use native dynamic arrays so the result tracks edits and source rows stay intact.
export function addView(model: Model, action: "ascending" | "descending" | "matching") {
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
  const source = "'" + sheets[sheet].name.replaceAll("'", "''") + "'!";
  const ref = source + col(left - 1) + first + ":" + col(right - 1) + last;
  const key = col(column - 1);
  const formula =
    action === "matching"
      ? `=FILTER(${ref},${source}${key}${first}:${key}${last}=${source}${key}${row},"No matches")`
      : `=SORT(${ref},${column - left + 1},${action === "ascending" ? 1 : -1})`;
  model.newSheet();
  model.setSelectedSheet(sheets.length);
  model.setUserInput(sheets.length, 1, 1, formula);
  model.setSelectedCell(1, 1);
}
