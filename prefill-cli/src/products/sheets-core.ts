
import { readFileSync } from "node:fs";

import { createRequire } from "node:module";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { CliError } from "../args.ts";

import { type DriveData } from "./drive.ts";

let ironCalcReady = false;

export function ensureIronCalc(): void {
  if (ironCalcReady) return;
  const req = createRequire(import.meta.url);
  const wasmPath = req.resolve("@ironcalc/wasm-xlsx/wasm_bg.wasm");
  const wasmBytes = readFileSync(wasmPath);
  initSync({ module: wasmBytes });
  ironCalcReady = true;
}

export function colNameToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    const code = ch.charCodeAt(0) - 64;
    if (code < 1 || code > 26) throw new CliError("invalid_cell", `Invalid column letters: ${letters}`);
    n = n * 26 + code;
  }
  return n;
}

export function colIndexToName(col1: number): string {
  let n = col1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function parseCellRef(ref: string): { row: number; col: number } {
  const m = /^([A-Za-z]{1,3})(\d+)$/.exec(ref.trim());
  if (!m) throw new CliError("invalid_cell", `Invalid A1 cell reference: ${ref}`);
  const col = colNameToIndex(m[1]);
  const row = Number(m[2]);
  if (row < 1 || row > 1_048_576 || col < 1 || col > 16_384) {
    throw new CliError("invalid_cell", `Cell reference out of bounds: ${ref}`);
  }
  return { row, col };
}

export function parseRangeRef(range: string): { r1: number; c1: number; r2: number; c2: number } {
  const parts = range.split(":");
  if (parts.length === 1) {
    const p = parseCellRef(parts[0]);
    return { r1: p.row, c1: p.col, r2: p.row, c2: p.col };
  }
  if (parts.length === 2) {
    const a = parseCellRef(parts[0]);
    const b = parseCellRef(parts[1]);
    return {
      r1: Math.min(a.row, b.row),
      c1: Math.min(a.col, b.col),
      r2: Math.max(a.row, b.row),
      c2: Math.max(a.col, b.col),
    };
  }
  throw new CliError("invalid_range", `Invalid cell range: ${range}`);
}

export function openWorkbookModel(data: Pick<DriveData, "ironcalc" | "tabs">): Model {
  ensureIronCalc();
  if (data.ironcalc !== undefined) {
    const bytes = new Uint8Array(Buffer.from(data.ironcalc, "base64"));
    return Model.fromBytes(bytes, "en");
  }
  const model = new Model("Workbook", "en", "UTC", "en");
  const tabs = data.tabs ?? [{ name: "Sheet1", cells: {} }];
  model.pauseEvaluation();
  tabs.forEach((tab, idx) => {
    if (idx > 0) model.newSheet();
    if (tab.name) model.renameSheet(idx, tab.name);
    for (const [addr, raw] of Object.entries(tab.cells ?? {})) {
      try {
        const { row, col } = parseCellRef(addr);
        model.setUserInput(idx, row, col, raw);
      } catch {
        // Skip invalid legacy address
      }
    }
  });
  model.resumeEvaluation();
  model.evaluate();
  const cleanBytes = model.toBytes();
  model.free();
  return Model.fromBytes(cleanBytes, "en");
}

export function saveWorkbookModel(model: Model): string {
  model.evaluate();
  return Buffer.from(model.toBytes()).toString("base64");
}

export function parseCsvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (inQuotes) {
      if (ch === '"' && csv[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && csv[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function workbookFromCsv(csv: string, sheetName = "Sheet1"): string {
  ensureIronCalc();
  const model = new Model("Workbook", "en", "UTC", "en");
  try {
    model.renameSheet(0, sheetName);
    const rows = parseCsvRows(csv);
    model.pauseEvaluation();
    rows.forEach((r, ri) => {
      r.forEach((val, ci) => {
        if (val !== "") model.setUserInput(0, ri + 1, ci + 1, val);
      });
    });
    model.resumeEvaluation();
    return saveWorkbookModel(model);
  } finally {
    model.free();
  }
}

export function resolveSheetIndex(model: Model, ref: string | undefined): { index: number; name: string } {
  const props = model.getWorksheetsProperties();
  if (ref === undefined) {
    const index = model.getSelectedSheet();
    return { index, name: props[index]?.name ?? `Sheet${index + 1}` };
  }
  const asNum = Number(ref);
  if (Number.isInteger(asNum) && asNum >= 0 && asNum < props.length) {
    return { index: asNum, name: props[asNum].name };
  }
  const byName = props.findIndex((p) => p.name.toLowerCase() === ref.toLowerCase());
  if (byName !== -1) return { index: byName, name: props[byName].name };
  throw new CliError("not_found", `Worksheet not found: ${ref}. Available: ${props.map((p) => p.name).join(", ")}`);
}

export function readSheetData(model: Model, sheetIdx: number, rangeStr?: string, maxScanRows = 500) {
  let r1 = 1;
  let c1 = 1;
  let r2 = 0;
  let c2 = 0;

  if (rangeStr) {
    const bounds = parseRangeRef(rangeStr);
    ({ r1, c1, r2, c2 } = bounds);
  } else {
    for (let r = 1; r <= maxScanRows; r++) {
      const cols = model.getColumnsWithData(sheetIdx, r);
      if (cols.length > 0) {
        r2 = r;
        for (const c of cols) if (c > c2) c2 = c;
      }
    }
  }

  const cells: Record<string, string> = {};
  const rows: string[][] = [];
  if (r2 >= r1 && c2 >= c1) {
    for (let r = r1; r <= r2; r++) {
      const line: string[] = [];
      for (let c = c1; c <= c2; c++) {
        const val = model.getFormattedCellValue(sheetIdx, r, c);
        line.push(val);
        if (val !== "") {
          cells[`${colIndexToName(c)}${r}`] = val;
        }
      }
      rows.push(line);
    }
  }
  return { range: r2 >= r1 && c2 >= c1 ? `${colIndexToName(c1)}${r1}:${colIndexToName(c2)}${r2}` : null, rows, cells };
}

export function escapeCsvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
