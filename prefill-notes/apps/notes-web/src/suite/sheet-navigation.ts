
import { position } from "./grid.ts";
import { MAX_ROW, MAX_COL } from "./sheet-selection-fill.ts";
import type { Model } from "@ironcalc/wasm-xlsx";



/**
 * Extend selection to the edge of contiguous data in `direction` (Ctrl/Cmd + Shift + Arrow).
 * Follows Google Sheets / Excel edge-jump semantics while keeping the anchor cell fixed.
 */
export function expandSelectionToEdge(
  model: Model,
  direction: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight",
): void {
  const v = model.getSelectedView();
  const [r1, c1, r2, c2] = v.range;
  const anchorRow = v.row;
  const anchorCol = v.column;
  // Determine the moving (active-edge) corner opposite the anchor
  let curRow = r1 === anchorRow ? r2 : r1;
  let curCol = c1 === anchorCol ? c2 : c1;
  const sheet = v.sheet;

  const isFilled = (r: number, c: number) =>
    r >= 1 && r <= MAX_ROW && c >= 1 && c <= MAX_COL && model.getFormattedCellValue(sheet, r, c).trim() !== "";

  if (direction === "ArrowDown" || direction === "ArrowUp") {
    const scanCol = isFilled(curRow, anchorCol) ? anchorCol : curCol;
    const rows = Array.from(model.getRowsWithData(sheet, scanCol)).sort((a, b) => a - b);
    const step = direction === "ArrowDown" ? 1 : -1;
    const nextRow = curRow + step;
    if (nextRow < 1 || nextRow > MAX_ROW) return;

    if (isFilled(curRow, scanCol) && isFilled(nextRow, scanCol)) {
      let r = nextRow;
      while (r + step >= 1 && r + step <= MAX_ROW && isFilled(r + step, scanCol)) {
        r += step;
      }
      curRow = r;
    } else {
      if (step === 1) {
        const hit = rows.find((r) => r > curRow);
        curRow = hit ?? Math.max(curRow, rows.at(-1) ?? Math.min(MAX_ROW, curRow + 50));
      } else {
        const hit = [...rows].reverse().find((r) => r < curRow);
        curRow = hit ?? 1;
      }
    }
  } else {
    const scanRow = isFilled(anchorRow, curCol) ? anchorRow : curRow;
    const cols = Array.from(model.getColumnsWithData(sheet, scanRow)).sort((a, b) => a - b);
    const step = direction === "ArrowRight" ? 1 : -1;
    const nextCol = curCol + step;
    if (nextCol < 1 || nextCol > MAX_COL) return;

    if (isFilled(scanRow, curCol) && isFilled(scanRow, nextCol)) {
      let c = nextCol;
      while (c + step >= 1 && c + step <= MAX_COL && isFilled(scanRow, c + step)) {
        c += step;
      }
      curCol = c;
    } else {
      if (step === 1) {
        const hit = cols.find((c) => c > curCol);
        curCol = hit ?? Math.max(curCol, cols.at(-1) ?? Math.min(MAX_COL, curCol + 26));
      } else {
        const hit = [...cols].reverse().find((c) => c < curCol);
        curCol = hit ?? 1;
      }
    }
  }

  model.setSelectedCell(anchorRow, anchorCol);
  model.setSelectedRange(anchorRow, anchorCol, curRow, curCol);
}

/**
 * Parse a cell or range reference for Go To (Ctrl/Cmd+G):
 * Supports `B15`, `A1:D20`, `Sheet2!C4`, `'My Sheet'!A1:B10`.
 */
export function parseCellReference(
  input: string,
  sheetNames: string[],
): { sheetIndex?: number; top: number; left: number; bottom: number; right: number } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let sheetIndex: number | undefined;
  let refPart = trimmed;
  const bang = trimmed.lastIndexOf("!");
  if (bang !== -1) {
    let rawSheet = trimmed.slice(0, bang).trim();
    if (rawSheet.startsWith("'") && rawSheet.endsWith("'") && rawSheet.length >= 2) {
      rawSheet = rawSheet.slice(1, -1).replaceAll("''", "'");
    }
    const idx = sheetNames.findIndex((s) => s.toLowerCase() === rawSheet.toLowerCase());
    if (idx === -1) return null;
    sheetIndex = idx;
    refPart = trimmed.slice(bang + 1).trim();
  }

  const parts = refPart.toUpperCase().split(":");
  if (parts.length > 2) return null;
  try {
    const [c1, r1] = position(parts[0]);
    if (parts.length === 1) {
      return { sheetIndex, top: r1 + 1, left: c1 + 1, bottom: r1 + 1, right: c1 + 1 };
    }
    const [c2, r2] = position(parts[1]);
    return {
      sheetIndex,
      top: Math.min(r1, r2) + 1,
      left: Math.min(c1, c2) + 1,
      bottom: Math.max(r1, r2) + 1,
      right: Math.max(c1, c2) + 1,
    };
  } catch {
    return null;
  }
}

export function currentTimeString(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
}
