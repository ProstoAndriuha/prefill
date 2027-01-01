import type { Model } from "@ironcalc/wasm-xlsx";

export type ContextTarget = "cell" | "row" | "column";

export interface MenuState {
  x: number;
  y: number;
  target: ContextTarget;
}

const HEADER_W = 30;
const HEADER_H = 28;
export const MAX_ROW = 1048576;
export const MAX_COL = 16384;

const IS_MAC = typeof navigator !== "undefined" && /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
export const ALT_MOD = IS_MAC ? "⌘⌥" : "Ctrl+Alt+";

export function hitTestGrid(model: Model, relX: number, relY: number): { target: ContextTarget; row: number; col: number } | null {
  const v = model.getSelectedView();
  const sheet = v.sheet;
  const topRow = Math.max(1, v.top_row || 1);
  const leftCol = Math.max(1, v.left_column || 1);

  const findRow = (py: number) => {
    let acc = HEADER_H;
    for (let r = topRow; r < topRow + 400 && r <= MAX_ROW; r++) {
      let h = 24;
      try {
        h = model.getRowHeight(sheet, r) || 24;
      } catch {
        h = 24;
      }
      if (py < acc + h) return r;
      acc += h;
    }
    return v.row;
  };

  const findCol = (px: number) => {
    let acc = HEADER_W;
    for (let c = leftCol; c < leftCol + 120 && c <= MAX_COL; c++) {
      let w = 100;
      try {
        w = model.getColumnWidth(sheet, c) || 100;
      } catch {
        w = 100;
      }
      if (px < acc + w) return c;
      acc += w;
    }
    return v.column;
  };

  if (relX > HEADER_W && relY >= 0 && relY < HEADER_H) {
    return { target: "column", row: 1, col: findCol(relX) };
  }
  if (relX >= 0 && relX < HEADER_W && relY > HEADER_H) {
    return { target: "row", row: findRow(relY), col: 1 };
  }
  if (relX >= HEADER_W && relY >= HEADER_H) {
    return { target: "cell", row: findRow(relY), col: findCol(relX) };
  }
  return null;
}
