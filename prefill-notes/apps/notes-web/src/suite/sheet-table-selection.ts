import { type Model } from "@ironcalc/wasm-xlsx";

import { dataRegionBounds } from "./workbook.ts";

import { type CreateTableOptions } from "./sheet-table-theme.ts";
import { formatRangeAsTable } from "./sheet-table-format.ts";
export function resolveTableTarget(model: Model): { sheet: number; top: number; left: number; bottom: number; right: number; hasData: boolean } {
  const v = model.getSelectedView();
  const [r1, c1, r2, c2] = v.range;
  const top = Math.min(r1, r2);
  const bottom = Math.max(r1, r2);
  const left = Math.min(c1, c2);
  const right = Math.max(c1, c2);

  if (bottom > top || right > left) {
    let hasData = false;
    for (let r = top; r <= bottom && !hasData; r++) {
      for (let c = left; c <= right; c++) {
        if (model.getFormattedCellValue(v.sheet, r, c).trim() !== "") {
          hasData = true;
          break;
        }
      }
    }
    return { sheet: v.sheet, top, left, bottom, right, hasData };
  }

  const region = dataRegionBounds(model, v.sheet, v.row, v.column);
  if (region && (region.bottom > region.top || region.right > region.left)) {
    return { sheet: v.sheet, ...region, hasData: true };
  }

  const cellHasData = model.getFormattedCellValue(v.sheet, v.row, v.column).trim() !== "";
  return { sheet: v.sheet, top: v.row, left: v.column, bottom: v.row, right: v.column, hasData: cellHasData };
}

/**
 * Create a brand-new blank table anchored at the active cell with headers and styled rows.
 */
export function createBlankTable(model: Model, options: CreateTableOptions): { top: number; left: number; bottom: number; right: number } {
  const v = model.getSelectedView();
  const rows = Math.max(2, Math.min(500, Math.round(options.rows)));
  const cols = Math.max(1, Math.min(50, Math.round(options.cols)));
  const top = v.row;
  const left = v.column;
  const bottom = Math.min(1048576, top + rows - 1);
  const right = Math.min(16384, left + cols - 1);

  model.pauseEvaluation();
  try {
    if (options.hasHeader) {
      for (let c = left; c <= right; c++) {
        const idx = c - left;
        const existing = model.getCellContent(v.sheet, top, c).trim();
        if (!existing) {
          const label = options.headers?.[idx] ?? `Column ${idx + 1}`;
          model.setUserInput(v.sheet, top, c, label);
        }
      }
    }
  } finally {
    model.resumeEvaluation();
  }

  return formatRangeAsTable(model, v.sheet, top, left, bottom, right, {
    themeId: options.themeId,
    hasHeader: options.hasHeader,
    bandedRows: options.bandedRows,
    totalRow: options.totalRow,
    autoFit: options.autoFit,
  });
}

/**
 * Remove table formatting (fills, borders, header bold) from a range while keeping cell values intact.
 */
export function removeTableFormatting(model: Model, sheet: number, top: number, left: number, bottom: number, right: number): void {
  model.rangeClearFormatting(sheet, top, left, bottom, right);
}

export { autoFitColumns } from "./sheet-column-widths.ts";
