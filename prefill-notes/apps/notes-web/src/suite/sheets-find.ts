import type { Model } from "@ironcalc/wasm-xlsx";
import { col } from "./grid.ts";
import { populatedCells } from "./workbook.ts";

export interface FindOptions {
  scope: "sheet" | "all";
  matchCase: boolean;
  matchEntireCell: boolean;
  searchFormulas: boolean;
}

export interface FindMatch {
  sheet: number;
  sheetName: string;
  row: number;
  column: number;
  address: string;
  value: string;
  isFormula: boolean;
}

export const DEFAULT_FIND_OPTIONS: FindOptions = {
  scope: "sheet",
  matchCase: false,
  matchEntireCell: false,
  searchFormulas: false,
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Return true if `haystack` satisfies the Find query under `options`. */
export function cellMatches(
  haystack: string,
  query: string,
  options: Pick<FindOptions, "matchCase" | "matchEntireCell">,
): boolean {
  if (!query) return false;
  const a = options.matchCase ? haystack : haystack.toLowerCase();
  const b = options.matchCase ? query : query.toLowerCase();
  return options.matchEntireCell ? a === b : a.includes(b);
}

/** Replace literal occurrences of `query` in `source` with `replacement` under `options`. */
export function replaceCellText(
  source: string,
  query: string,
  replacement: string,
  options: Pick<FindOptions, "matchCase" | "matchEntireCell">,
): string {
  if (!query) return source;
  if (options.matchEntireCell) {
    return cellMatches(source, query, options) ? replacement : source;
  }
  const flags = options.matchCase ? "g" : "gi";
  return source.replace(new RegExp(escapeRegExp(query), flags), () => replacement);
}

/** Search the active sheet or all sheets for cells matching `query`. */
export function findInWorkbook(
  model: Model,
  query: string,
  options: FindOptions,
): FindMatch[] {
  if (!query) return [];
  const sheets = model.getWorksheetsProperties();
  const targets =
    options.scope === "all"
      ? sheets.map((s, i) => ({ index: i, name: s.name }))
      : (() => {
          const idx = model.getSelectedSheet();
          return [{ index: idx, name: sheets[idx]?.name ?? `Sheet ${idx + 1}` }];
        })();

  const matches: FindMatch[] = [];
  for (const { index, name } of targets) {
    const { entries } = populatedCells(model, index);
    for (const [row, column] of entries) {
      const content = model.getCellContent(index, row, column);
      const isFormula = content.startsWith("=");
      const text = options.searchFormulas ? content : model.getFormattedCellValue(index, row, column);
      if (cellMatches(text, query, options)) {
        matches.push({
          sheet: index,
          sheetName: name,
          row,
          column,
          address: `${col(column - 1)}${row}`,
          value: text,
          isFormula,
        });
      }
    }
  }
  return matches;
}

/** Replace a single match inside `model`. Returns true when the cell changed. */
export function replaceMatch(
  model: Model,
  match: FindMatch,
  query: string,
  replacement: string,
  options: FindOptions,
): boolean {
  const source = options.searchFormulas
    ? model.getCellContent(match.sheet, match.row, match.column)
    : model.getFormattedCellValue(match.sheet, match.row, match.column);
  if (!cellMatches(source, query, options)) return false;
  const next = replaceCellText(source, query, replacement, options);
  if (next === source && model.getCellContent(match.sheet, match.row, match.column) === next) return false;
  if (next === "") model.rangeClearContents(match.sheet, match.row, match.column, match.row, match.column);
  else model.setUserInput(match.sheet, match.row, match.column, next);
  return true;
}

/** Replace all matches in one pass inside `pauseEvaluation` / `resumeEvaluation`. */
export function replaceAllMatches(
  model: Model,
  matches: FindMatch[],
  query: string,
  replacement: string,
  options: FindOptions,
): number {
  if (!query || !matches.length) return 0;
  let count = 0;
  model.pauseEvaluation();
  try {
    for (const match of matches) {
      if (replaceMatch(model, match, query, replacement, options)) count++;
    }
  } finally {
    model.resumeEvaluation();
  }
  if (count > 0) model.evaluate();
  return count;
}

/**
 * Find the innermost open formula function call at the end of `text` (respecting
 * quoted strings and nested parentheses).
 * E.g. `=IF(SUM(A1:A5)>10,"y","n"` -> `"IF"`, `=IF(SUM(A1:A5` -> `"SUM"`.
 */
export function activeFormulaFunction(text: string): string | null {
  if (!/^\s*=/.test(text)) return null;
  const stack: (string | null)[] = [];
  let outerFn: string | null = null;
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === "(") {
      const before = text.slice(0, i);
      const m = /([A-Za-z][A-Za-z0-9_.]*)\s*$/.exec(before);
      const fn = m ? m[1].toUpperCase() : null;
      if (stack.length === 0 && fn && !outerFn) outerFn = fn;
      stack.push(fn);
    } else if (ch === ")") {
      stack.pop();
    }
  }
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i]) return stack[i];
  }
  return outerFn;
}

/** Step decimal places up (+1) or down (-1) for an Excel/IronCalc number format string. */
export function stepNumberFormatDecimals(numFmt: string, delta: 1 | -1): string {
  const fmt = numFmt || "general";
  if (/^general$/i.test(fmt)) {
    return delta > 0 ? "0.0" : "0";
  }
  // Percentage formats
  if (fmt.includes("%")) {
    const m = /0(?:\.(0+))?%/.exec(fmt);
    const cur = m?.[1]?.length ?? 0;
    const next = Math.max(0, Math.min(8, cur + delta));
    return next === 0 ? "0%" : `0.${"0".repeat(next)}%`;
  }
  // Scientific
  if (/E\+00/i.test(fmt)) {
    const m = /0(?:\.(0+))?E\+00/i.exec(fmt);
    const cur = m?.[1]?.length ?? 0;
    const next = Math.max(0, Math.min(8, cur + delta));
    return next === 0 ? "0E+00" : `0.${"0".repeat(next)}E+00`;
  }
  // Currency or plain grouped numbers
  const currencyMatch = /^"([^"]+)"/.exec(fmt);
  const decMatch = /[#0]\.(0+)/.exec(fmt);
  const cur = decMatch?.[1]?.length ?? 0;
  const next = Math.max(0, Math.min(8, cur + delta));
  const dec = next === 0 ? "" : `.${"0".repeat(next)}`;
  if (currencyMatch) return `"${currencyMatch[1]}"#,##0${dec}`;
  if (fmt.includes(",")) return `#,##0${dec}`;
  return `0${dec}`;
}
