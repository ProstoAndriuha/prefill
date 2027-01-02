import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction, type TouchEvent } from "react";
import { PENS, type Pen } from "../journal/types";
import type { DrawTool } from "./Doodle";

type Options = {
  area: RefObject<HTMLTextAreaElement | null>;
  rewindNow: RefObject<(which: "undo" | "redo") => void>;
  go: (to: number) => void;
  setPen: (pen: Pen) => void;
  index: number;
  setDraw: Dispatch<SetStateAction<DrawTool | null>>;
  pickFiles: (accept?: string, camera?: boolean) => void;
  draw: DrawTool | null;
  canWrite: boolean;
  right: string | undefined;
};

export function useEditorKeys({ area, rewindNow, go, setPen, index, setDraw, pickFiles, draw, canWrite, right }: Options) {
  // Undo and redo from the Edit menu, or by shaking a phone, arrive as input events instead of keys.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const on = (e: InputEvent) => {
      if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return;
      e.preventDefault();
      rewindNow.current(e.inputType === "historyUndo" ? "undo" : "redo");
    };
    el.addEventListener("beforeinput", on);
    return () => el.removeEventListener("beforeinput", on);
  }, [right, canWrite]);

  const keys = useRef({ go, setPen, index, setDraw, pickFiles, draw, canWrite });
  keys.current = { go, setPen, index, setDraw, pickFiles, draw, canWrite };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[aria-modal="true"]')) return;
      // Cmd or Ctrl Z undoes, with Shift (or Ctrl Y) redoes. Other fields, like a caption, keep their own.
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (key === "z" || key === "y")) {
        const el = e.target as HTMLElement;
        if (el !== area.current && (el.isContentEditable || /^(TEXTAREA|INPUT|SELECT)$/.test(el.tagName))) return;
        e.preventDefault();
        rewindNow.current(key === "y" || e.shiftKey ? "redo" : "undo");
        return;
      }
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = keys.current;
      if (e.key === "Escape") return k.draw ? k.setDraw(null) : (document.activeElement as HTMLElement | null)?.blur();
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName));
      if (typing) return;
      if (e.key === "ArrowLeft") k.go(k.index - 1);
      else if (e.key === "ArrowRight") k.go(k.index + 1);
      else if (/^[1-5]$/.test(e.key)) k.setPen(PENS[Number(e.key) - 1]);
      else if (k.canWrite && (e.key === "d" || e.key === "D")) k.setDraw(k.draw === "doodle" ? null : "doodle");
      else if (k.canWrite && (e.key === "e" || e.key === "E")) k.setDraw(k.draw === "eraser" ? null : "eraser");
      else if (k.canWrite && (e.key === "p" || e.key === "P")) k.pickFiles();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // Swipes on a touch screen: sideways turns the page.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    if (draw || (e.target as Element).closest("[data-print]")) return void (touch.current = null);
    touch.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    if (!start || getSelection()?.toString()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 45) keys.current.go(keys.current.index + (dx < 0 ? 1 : -1));
  };

  return { onTouchStart, onTouchEnd };
}
