import { type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import type { IconName } from "../icons";
import { EditorGlyph } from "./EditorGlyph";
import { modKey } from "../platform";
// ── Platform shortcut & floating anchor helpers ──

export function shortcutHint(key: string, shift = false): string {
  if (modKey === "⌘") return `⌘${shift ? "⇧" : ""}${key}`;
  return `Ctrl+${shift ? "Shift+" : ""}${key}`;
}

export type FloatingPos = { top: number; left: number; placement: "below" | "above" };

export function clampFloatingPos(rect: DOMRect, width: number, height: number, gap = 6, margin = 8): FloatingPos {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const safeW = Math.min(width, Math.max(160, vw - margin * 2));
  const left = Math.max(margin, Math.min(rect.left, vw - safeW - margin));
  const below = rect.bottom + gap;
  if (below + height <= vh - margin) {
    return { top: below, left, placement: "below" };
  }
  const above = rect.top - gap - height;
  if (above >= margin) {
    return { top: above, left, placement: "above" };
  }
  return { top: Math.max(margin, Math.min(below, vh - height - margin)), left, placement: "below" };
}

export function measureLinkAnchor(editor: Editor, range?: { from: number; to: number } | null): DOMRect | null {
  if (editor.isDestroyed) return null;
  const { view, state } = editor;
  const maxPos = state.doc.content.size;
  const from = Math.max(0, Math.min(maxPos, range?.from ?? state.selection.from));
  const to = Math.max(from, Math.min(maxPos, range?.to ?? state.selection.to));

  try {
    let caretCoords: { left: number; right: number; top: number; bottom: number } | null = null;
    try {
      caretCoords = view.coordsAtPos(from);
    } catch {
      caretCoords = null;
    }

    const dom = view.domAtPos(from);
    const baseEl = dom.node instanceof Element ? dom.node : dom.node.parentElement;
    let anchor = baseEl?.closest("a") as HTMLAnchorElement | null;
    if (!anchor && dom.node instanceof Element) {
      const child = dom.node.childNodes[dom.offset];
      const prev = dom.offset > 0 ? dom.node.childNodes[dom.offset - 1] : null;
      if (child instanceof Element) anchor = child.closest("a") ?? (child.querySelector("a") as HTMLAnchorElement | null);
      if (!anchor && prev instanceof Element) anchor = prev.closest("a");
    }

    if (anchor && view.dom.contains(anchor)) {
      const rects = Array.from(anchor.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
      if (rects.length === 1) return rects[0];
      if (rects.length > 1) {
        if (caretCoords) {
          const hit = rects.find(
            (r) =>
              caretCoords!.top <= r.bottom + 2 &&
              caretCoords!.bottom >= r.top - 2 &&
              caretCoords!.left <= r.right + 4 &&
              caretCoords!.left >= r.left - 4,
          );
          if (hit) return hit;
        }
        return rects[0];
      }
      return anchor.getBoundingClientRect();
    }

    if (caretCoords) {
      let endCoords = caretCoords;
      if (to > from) {
        try {
          endCoords = view.coordsAtPos(to);
        } catch {
          endCoords = caretCoords;
        }
      }
      const left = Math.min(caretCoords.left, endCoords.left);
      const top = Math.min(caretCoords.top, endCoords.top);
      const right = Math.max(caretCoords.right, endCoords.right);
      const bottom = Math.max(caretCoords.bottom, endCoords.bottom);
      return new DOMRect(left, top, Math.max(1, right - left), Math.max(16, bottom - top));
    }
  } catch {
    return null;
  }
  return null;
}

export function measureActiveTable(editor: Editor): HTMLTableElement | null {
  if (editor.isDestroyed) return null;
  try {
    const { from } = editor.state.selection;
    const dom = editor.view.domAtPos(from);
    const el = dom.node instanceof Element ? dom.node : dom.node.parentElement;
    const table = el?.closest("table") as HTMLTableElement | null;
    return table && editor.view.dom.contains(table) ? table : null;
  } catch {
    return null;
  }
}

// ── Inline SVG Icons for Google Docs Toolbar ──

export function ToolSvg({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export const PRESET_FONTS = ["Inter", "Arial", "Calibri", "Georgia", "Garamond", "Times New Roman", "Cambria", "Courier New", "Geist"];
export const PRESET_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];

export const TEXT_COLOR_SWATCHES = [
  "#000000", "#202124", "#434343", "#666666", "#999999", "#b7b7b7", "#d9d9d9", "#ffffff",
  "#980000", "#cc0000", "#c5221f", "#e69138", "#b06000", "#bf9000", "#137333", "#0b57d0",
  "#1155cc", "#3c78d8", "#45818e", "#674ea7", "#7627bb", "#a64d79", "#38761d", "#073763",
];

export const HIGHLIGHT_SWATCHES = [
  "#fff2a8", "#fef08a", "#fde68a", "#fed7aa", "#fecaca", "#fbcfe8", "#e9d5ff", "#ddd6fe",
  "#bfdbfe", "#bae6fd", "#a5f3fc", "#bbf7d0", "#d9f99d", "#e5e7eb", "#cbd5e1", "#f8fafc",
];

export const LINE_SPACINGS: { label: string; value: string }[] = [
  { label: "Single (1.0)", value: "1" },
  { label: "1.15", value: "1.15" },
  { label: "1.5", value: "1.5" },
  { label: "Double (2.0)", value: "2" },
];



/** Document styles: instantly change typography, heading hierarchy, spacing and page layout. */
export const DOC_STYLES: { id: string; label: string }[] = [
  { id: "minimal", label: "Minimal" },
  { id: "editorial", label: "Editorial" },
  { id: "academic", label: "Academic" },
  { id: "business", label: "Business" },
  { id: "typewriter", label: "Typewriter" },
  { id: "letter", label: "Personal letter" },
];

// ── Attachment views ──

export function Tool({ icon, label, onClick, active, disabled, dataLinkTrigger }: { icon: IconName; label: string; onClick: () => void; active?: boolean; disabled?: boolean; dataLinkTrigger?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      data-link-trigger={dataLinkTrigger ? "" : undefined}
    >
      <EditorGlyph name={icon} />
    </button>
  );
}
