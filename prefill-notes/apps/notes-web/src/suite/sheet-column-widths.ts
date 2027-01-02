import type { Model } from "@ironcalc/wasm-xlsx";
import { populatedCells } from "./workbook.ts";

/**
 * Measure populated cell text in the given column range and set readable widths (clamped 72..340 px).
 */
export function autoFitColumns(
  model: Model,
  sheet: number,
  startCol: number,
  endCol: number,
  startRow?: number,
  endRow?: number,
): number {
  let fitted = 0;
  const scanAll = startRow === undefined || endRow === undefined;
  const populated = scanAll ? populatedCells(model, sheet, { maxRows: 1000 }) : null;
  const rMin = startRow ?? 1;
  const rMax = endRow ?? Math.max(1, populated?.maxRow ?? 1);

  for (let c = startCol; c <= endCol; c++) {
    let maxChars = 0;
    if (scanAll && populated) {
      for (const [r, colIdx] of populated.entries) {
        if (colIdx !== c) continue;
        const text = model.getFormattedCellValue(sheet, r, c);
        for (const line of text.split("\n")) {
          if (line.length > maxChars) maxChars = line.length;
        }
      }
    } else {
      for (let r = rMin; r <= rMax; r++) {
        const text = model.getFormattedCellValue(sheet, r, c);
        for (const line of text.split("\n")) {
          if (line.length > maxChars) maxChars = line.length;
        }
      }
    }
    if (maxChars > 0) {
      const px = Math.max(76, Math.min(340, Math.round(maxChars * 8.2 + 24)));
      try {
        model.setColumnsWidth(sheet, c, c, px);
        fitted++;
      } catch {
        /* ignore */
      }
    }
  }
  return fitted;
}
