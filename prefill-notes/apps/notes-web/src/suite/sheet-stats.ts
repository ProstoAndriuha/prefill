/** Format the numeric cell count out of total selected cells for Sheets stats. */
export function formatNumericCount(numericCount: number, totalSelected: number): string {
  return `${numericCount} of ${totalSelected}`;
}
