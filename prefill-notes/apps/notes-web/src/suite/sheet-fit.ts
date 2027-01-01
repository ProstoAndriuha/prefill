import type { Model } from "@ironcalc/wasm-xlsx";
export type FitState = { sheet: number; lastCol: number; widths: number[]; target: number };
export function restoreFit(book: Model, f: FitState) {
  for (let c = 1; c <= f.lastCol; c++) {
    try {
      book.setColumnsWidth(f.sheet, c, c, f.widths[c - 1]);
    } catch {
      /* ignore */
    }
  }
}
export function applyFit(book: Model, f: FitState) {
  for (let c = 1; c <= f.lastCol; c++) {
    try {
      book.setColumnsWidth(f.sheet, c, c, f.target);
    } catch {
      /* ignore */
    }
  }
}
