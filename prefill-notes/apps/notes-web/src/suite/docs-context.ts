import { createContext, type ReactNode } from "react";
import type { Item } from "./storage";

export type AttachmentRender = (id: string, opts: { editable: boolean; selected: boolean; deleteNode: () => void }) => ReactNode;
export const AttachmentContext = createContext<AttachmentRender | null>(null);
export const ItemsContext = createContext<Item[]>([]);

export const sheetPreviewRows = 24;
export const sheetPreviewCols = 8;

export function sheetRows(rows: string[][]) {
  const rawRows = rows.filter((r) => r.some((c) => c.trim() !== ""));
  let cols = 1;
  for (const row of rawRows) {
    row.forEach((cell, i) => {
      if (cell.trim()) cols = Math.max(cols, i + 1);
    });
  }
  return rawRows.map((r) => r.slice(0, cols));
}
