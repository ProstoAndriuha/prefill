import { useBoardScroll } from "./useBoardScroll";
import { useEffect, useRef, useState } from "react";
import type { ColumnControls } from "./Columns";
import type { RowContext } from "./TaskRow";
import type { Entry, Section, Task } from "./types";
import { bySection } from "./views";

export type Drag = { id: string; x: number; y: number; dx: number; dy: number; w: number; over: { section: string | null; index: number } | null };

export type Press = { id: string; x: number; y: number; el: HTMLElement; touch: boolean; timer?: ReturnType<typeof setTimeout>; pointer: number };

export function useBoardController({
  tasks,
  sections,
  ctx,
  onMove,
  onAdd,
  controls,
  onDelete,
  onDuplicate,
  onSchedule,
}: {
  tasks: Entry<Task>[];
  sections: Section[];
  ctx: RowContext;
  /** Puts a task in a section, before the task at `index` among that column's others. */
  onMove: (id: string, section: string | null, index: number) => void;
  onAdd: (section: string | null) => void;
  controls: ColumnControls;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onSchedule: (id: string) => void;
}) {
  const columns = bySection(tasks, sections);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const press = useRef<Press | null>(null);
  const pointers = useRef<{
    move: (e: PointerEvent) => void;
    up: (e: PointerEvent) => void;
    cancel: (e: PointerEvent) => void;
  } | null>(null);
  /** Where the pointer is while dragging, for edge auto-scroll. */
  const pointerAt = useRef<{ x: number; y: number } | null>(null);
  const scrollFrame = useRef(0);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const moved = useRef(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const selected = tasks.find((t) => t.id === menu);
  const [moving, setMoving] = useState<{ from: string; to: string } | null>(null);
  const action = "block min-h-11 w-full px-4 text-left text-sm hover:bg-paper";
  const { scroller, nav, hint, dismissHint, measureNav, scrollBy } = useBoardScroll(columns.length);
  const colName = (id: string | null) => (id === null ? "Tasks" : (sections.find((s) => s.id === id)?.name ?? ""));

  const setDragNow = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  const where = (x: number, y: number, id: string): Drag["over"] => {
    const col = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-col]");
    if (!col) return null;
    const cards = [...col.querySelectorAll<HTMLElement>("[data-card]")].filter((c) => c.dataset.card !== id);
    let index = cards.findIndex((c) => {
      const r = c.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    if (index < 0) index = cards.length;
    return { section: col.dataset.col || null, index };
  };

  // Near the board's left or right edge the columns scroll, so off-screen columns can be reached.
  const autoScroll = () => {
    scrollFrame.current = 0;
    const d = dragRef.current;
    const pt = pointerAt.current;
    const el = scroller.current;
    if (!d || !pt || !el) return;
    const r = el.getBoundingClientRect();
    const edge = 72;
    let dx = 0;
    if (pt.x < r.left + edge) dx = -Math.min(26, Math.ceil((r.left + edge - pt.x) / 3));
    else if (pt.x > r.right - edge) dx = Math.min(26, Math.ceil((pt.x - (r.right - edge)) / 3));
    if (dx) {
      const before = el.scrollLeft;
      el.scrollLeft += dx;
      if (el.scrollLeft !== before) {
        const over = where(pt.x, pt.y, d.id);
        if (over) setDragNow({ ...d, x: pt.x, y: pt.y, over });
      }
    }
    scrollFrame.current = requestAnimationFrame(autoScroll);
  };

  const start = (p: Press, x: number, y: number) => {
    const r = p.el.getBoundingClientRect();
    moved.current = true;
    try {
      if (!p.touch) p.el.setPointerCapture(p.pointer);
    } catch {
      /* the pointer is gone */
    }
    pointerAt.current = { x, y };
    setDragNow({ id: p.id, x, y, dx: p.x - r.left, dy: p.y - r.top, w: r.width, over: where(x, y, p.id) });
    if (!scrollFrame.current) scrollFrame.current = requestAnimationFrame(autoScroll);
  };

  const finishDrag = (commit: boolean, x?: number, y?: number) => {
    const p = press.current;
    if (p?.timer) clearTimeout(p.timer);
    press.current = null;
    pointerAt.current = null;
    if (scrollFrame.current) {
      cancelAnimationFrame(scrollFrame.current);
      scrollFrame.current = 0;
    }
    const ls = pointers.current;
    if (ls) {
      removeEventListener("pointermove", ls.move);
      removeEventListener("pointerup", ls.up);
      removeEventListener("pointercancel", ls.cancel);
      pointers.current = null;
    }
    const d = dragRef.current;
    if (commit && d && x !== undefined && y !== undefined) {
      let over = where(x, y, d.id);
      if (!over) {
        // Released inside the board but not over a column (a gap or the edge): use the last target.
        const sc = scroller.current?.getBoundingClientRect();
        if (sc && x >= sc.left && x <= sc.right && y >= sc.top - 40 && y <= sc.bottom + 40) over = d.over;
      }
      if (over) onMoveRef.current(d.id, over.section, over.index);
    }
    setDragNow(null);
  };
  const cancelDrag = useRef(() => {});
  cancelDrag.current = () => finishDrag(false);

  // While dragging on a touch screen, the page must not scroll under the finger.
  useEffect(() => {
    if (!drag) return;
    const stop = (e: TouchEvent) => e.preventDefault();
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        cancelDrag.current();
      }
    };
    document.addEventListener("touchmove", stop, { passive: false });
    addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("touchmove", stop);
      removeEventListener("keydown", esc, true);
    };
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      clearTimeout(press.current?.timer);
      if (scrollFrame.current) cancelAnimationFrame(scrollFrame.current);
      const ls = pointers.current;
      if (ls) {
        removeEventListener("pointermove", ls.move);
        removeEventListener("pointerup", ls.up);
        removeEventListener("pointercancel", ls.cancel);
      }
    },
    [],
  );
  useEffect(() => {
    if (!moving) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoving(null);
    };
    addEventListener("keydown", cancel);
    return () => removeEventListener("keydown", cancel);
  }, [moving]);

  const handlers = (id: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || press.current || (e.target as HTMLElement).closest("[data-nodrag]")) return;
      moved.current = false;
      const p: Press = {
        id,
        x: e.clientX,
        y: e.clientY,
        el: e.currentTarget,
        touch: e.pointerType !== "mouse",
        pointer: e.pointerId,
      };
      press.current = p;
      if (!p.touch) {
        try {
          p.el.setPointerCapture(e.pointerId);
        } catch {
          /* the pointer is gone */
        }
      }
      // Window-level listeners carry the drag, so it still ends cleanly if the pointer leaves the
      // card or the card re-renders while it is being moved.
      const move = (ev: PointerEvent) => {
        if (!press.current || ev.pointerId !== p.pointer) return;
        const d = dragRef.current;
        if (d) {
          pointerAt.current = { x: ev.clientX, y: ev.clientY };
          setDragNow({ ...d, x: ev.clientX, y: ev.clientY, over: where(ev.clientX, ev.clientY, d.id) });
          return;
        }
        const far = Math.hypot(ev.clientX - p.x, ev.clientY - p.y);
        if (p.touch && far > 8) {
          // A scroll, not a drag: let the browser have the gesture back.
          finishDrag(false);
          try {
            p.el.releasePointerCapture?.(p.pointer);
          } catch {
            /* the pointer is gone */
          }
        } else if (!p.touch && far > 5) start(p, ev.clientX, ev.clientY);
      };
      const up = (ev: PointerEvent) => {
        if (!press.current || ev.pointerId !== p.pointer) return;
        if (dragRef.current) finishDrag(true, ev.clientX, ev.clientY);
        else finishDrag(false);
      };
      const cancel = (ev: PointerEvent) => {
        if (ev.pointerId !== p.pointer) return;
        finishDrag(false);
      };
      pointers.current = { move, up, cancel };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", cancel);
      if (p.touch) p.timer = setTimeout(() => (navigator.vibrate?.(10), start(p, p.x, p.y)), 350);
    },
    onClick: () => {
      if (moved.current) return void (moved.current = false);
      ctx.onOpen(id);
    },
  });

  const dragging = drag && tasks.find((t) => t.id === drag.id);

  return {
    __model: true as const,
    columns,
    drag,
    moving,
    nav,
    hint,
    dismissHint,
    scrollBy,
    colName,
    sections,
    ctx,
    onAdd,
    controls,
    setMenu,
    setConfirm,
    setMoving,
    scroller,
    measureNav,
    handlers,
    onMove,
    onDelete,
    onDuplicate,
    onSchedule,
    confirm,
    selected,
    action,
    dragging,
  };
}

export type BoardModel = Extract<ReturnType<typeof useBoardController>, { __model: true }>;
