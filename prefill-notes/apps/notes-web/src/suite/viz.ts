/** The largest selection a chart will read; above it the panel explains the size instead of sampling. */
export const MAX_CHART_CELLS = 2000;

export interface ChartRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
  /** Every cell the rectangle names, including cells beyond the chart cap. */
  total: number;
  /** True when the rectangle is larger than a chart may read; `cells` is then left empty. */
  tooLarge: boolean;
}

/** The rectangle a selection covers, and whether a chart may read all of it. */
export function chartRange(top: number, left: number, bottom: number, right: number): ChartRange {
  const total = (bottom - top + 1) * (right - left + 1);
  return { top, left, bottom, right, total, tooLarge: total > MAX_CHART_CELLS };
}

const MAX_SHEET_ROW = 1048576;
const MAX_SHEET_COLUMN = 16384;

/** Follow populated neighbors from the anchor until the full bounds are known or exceed the chart cap. */
export function populatedBlock(
  model: { getFormattedCellValue(sheet: number, row: number, column: number): string },
  sheet: number,
  anchorRow: number,
  anchorColumn: number,
): ChartRange | null {
  let top = anchorRow, bottom = anchorRow, left = anchorColumn, right = anchorColumn;
  const pending: [number, number][] = [[anchorRow, anchorColumn]];
  const visited = new Map<number, boolean>();
  const key = (row: number, column: number) => (row - 1) * MAX_SHEET_COLUMN + column;
  const neighbors = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const hasData = (row: number, column: number) => model.getFormattedCellValue(sheet, row, column).trim() !== "";

  try {
    for (let i = 0; i < pending.length; i++) {
      const [row, column] = pending[i];
      if (row < 1 || column < 1 || row > MAX_SHEET_ROW || column > MAX_SHEET_COLUMN || visited.has(key(row, column))) continue;
      const occupied = hasData(row, column);
      visited.set(key(row, column), occupied);
      if (!occupied) continue;

      top = Math.min(top, row);
      bottom = Math.max(bottom, row);
      left = Math.min(left, column);
      right = Math.max(right, column);
      const range = chartRange(top, left, bottom, right);
      if (range.tooLarge) return range; // Proven too large; do not use these partial bounds as a chart.
      for (const [dr, dc] of neighbors) pending.push([row + dr, column + dc]);
    }
    if (!visited.get(key(anchorRow, anchorColumn))) return null;
    // The chart reads a rectangle. Do not pull unrelated cells inside an irregular outline into it.
    for (let row = top; row <= bottom; row++)
      for (let column = left; column <= right; column++)
        if (!visited.has(key(row, column)) && hasData(row, column)) return null;
    return chartRange(top, left, bottom, right);
  } catch {
    return null; // A failed read cannot prove the suggestion is complete.
  }
}
