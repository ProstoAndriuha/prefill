import { type Editor as TiptapEditor } from "@tiptap/react";
import { type DrawingsApi } from "./drawing";
import type { Page } from "../notes/types";

export type EditorDrawings = DrawingsApi & { create: () => string; createPage: (title: string) => string };

export const PAPERS: [NonNullable<Page["paper"]>, string][] = [
  ["plain", "Plain"],
  ["dotted", "Dotted"],
  ["ruled", "Ruled"],
  ["grid", "Grid"],
];

export const FONTS: [NonNullable<Page["font"]>, string][] = [
  ["sans", "Sans"],
  ["serif", "Serif"],
  ["mono", "Mono"],
  ["hand", "Hand"],
];

/** Where the selection bubble should sit, in viewport pixels. */
export function bubbleSpot(editor: TiptapEditor): { top: number; left: number } | null {
  const { from, to, empty } = editor.state.selection;
  if (empty) return null;
  try {
    const a = editor.view.coordsAtPos(from);
    const b = editor.view.coordsAtPos(to);
    const mid = (a.left + b.right) / 2;
    const half = Math.min(230, window.innerWidth / 2);
    const left = Math.min(Math.max(mid, half), window.innerWidth - half);
    const top = Math.min(a.top, b.top) - 46;
    return { top: top < 6 ? Math.max(a.bottom, b.bottom) + 10 : top, left };
  } catch {
    return null;
  }
}
