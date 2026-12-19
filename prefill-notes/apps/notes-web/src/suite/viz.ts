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
