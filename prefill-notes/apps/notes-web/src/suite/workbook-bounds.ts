import { Model } from "@ironcalc/wasm-xlsx";


import { MAX_SHEET_ROW, MAX_SHEET_COL, populatedCells } from "./workbook-regions.ts";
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
