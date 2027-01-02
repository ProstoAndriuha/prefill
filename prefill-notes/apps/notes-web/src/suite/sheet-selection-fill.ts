import type { Model } from "@ironcalc/wasm-xlsx";



export const MAX_ROW = 1048576;
export const MAX_COL = 16384;

export function selectedBounds(model: Model) {
  const v = model.getSelectedView();
  const [r1, c1, r2, c2] = v.range;
  return {
    sheet: v.sheet,
    row: v.row,
    column: v.column,
    top: Math.min(r1, r2),
    bottom: Math.max(r1, r2),
    left: Math.min(c1, c2),
    right: Math.max(c1, c2),
  };
}

/**
 * Fill Down (Ctrl/Cmd+D):
 * - Multi-row selection: fills the top row down through the rest of the selection using IronCalc's autoFillRows (adjusts relative formulas!).
 * - Single-row selection (row > 1): fills from the row directly above into the selected row.
 */
export function fillDown(model: Model): number {
  const { sheet, top, bottom, left, right } = selectedBounds(model);
  const width = right - left + 1;
  if (bottom > top) {
    model.autoFillRows({ sheet, row: top, column: left, width, height: 1 }, bottom);
    model.evaluate();
    return (bottom - top) * width;
  }
  if (top > 1) {
    model.autoFillRows({ sheet, row: top - 1, column: left, width, height: 1 }, top);
    model.evaluate();
    return width;
  }
  return 0;
}

/**
 * Fill Right (Ctrl/Cmd+R):
 * - Multi-column selection: fills the leftmost column across the selection using IronCalc's autoFillColumns (adjusts relative formulas!).
 * - Single-column selection (column > 1): fills from the column directly to the left into the selected column.
 */
export function fillRight(model: Model): number {
  const { sheet, top, bottom, left, right } = selectedBounds(model);
  const height = bottom - top + 1;
  if (right > left) {
    model.autoFillColumns({ sheet, row: top, column: left, width: 1, height }, right);
    model.evaluate();
    return (right - left) * height;
  }
  if (left > 1) {
    model.autoFillColumns({ sheet, row: top, column: left - 1, width: 1, height }, left);
    model.evaluate();
    return height;
  }
  return 0;
}

/**
 * Remove duplicate rows in the active selection (or surrounding data region).
 * Compares formatted row values across all columns of the range, keeps the first occurrence,
 * shifts unique rows up, and clears the trailing rows.
 */
