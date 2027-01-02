import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addDays, dayKey, durationLabel, parseDay, startOfWeek, timeLabel } from "./dates";
import type { RowContext } from "./TaskRow";
import type { Entry, Task } from "./types";
import { CalendarMode, HOUR, SNAP, toTime, snap, rangeTitle, Drag } from "./calendarLayout";
export { type CalendarMode, HOUR, SNAP, MONTHS, WEEKDAY, toMin, toTime, snap, blockLength, rangeTitle, type Cluster, arrange, type Drag } from "./calendarLayout";

export function useCalendarController({
  tasks,
  today,
  ctx,
  phone,
  onSchedule,
  onEstimate,
}: {
  tasks: Entry<Task>[];
  today: string;
  ctx: RowContext;
  phone: boolean;
  onSchedule: (id: string, due: string, time: string | null) => void;
  onEstimate: (id: string, minutes: number) => void;
}) {
  const [mode, setModeState] = useState<CalendarMode>(() => {
    const saved = localStorage.getItem("prefill-tasks-calendar");
    return saved === "day" || saved === "week" || saved === "month" ? saved : phone ? "day" : "week";
  });
  const setMode = (m: CalendarMode) => {
    setModeState(m);
    localStorage.setItem("prefill-tasks-calendar", m);
  };
  const [anchor, setAnchor] = useState(today);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [stackOpen, setStackOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!stackOpen) return;
    const off = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest(".board-stack, .board-stack-pop")) setStackOpen(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setStackOpen(null);
    addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc);
    };
  }, [stackOpen]);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const press = useRef<{ kind: Drag["kind"]; id: string; grab: number; est: number; x: number; y: number; touch: boolean; el: HTMLElement; pointer: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const moved = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);

  const days = useMemo(() => {
    if (mode === "day") return [anchor];
    if (mode === "week") return Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchor), i));
    const first = startOfWeek(`${anchor.slice(0, 7)}-01`);
    return Array.from({ length: 42 }, (_, i) => addDays(first, i));
  }, [mode, anchor]);

  const step = (n: number) => {
    if (mode === "day") return setAnchor((a) => addDays(a, n));
    if (mode === "week") return setAnchor((a) => addDays(a, 7 * n));
    const d = parseDay(anchor);
    setAnchor(dayKey(new Date(d.getFullYear(), d.getMonth() + n, 1)));
  };

  const open = tasks.filter((t) => t.data.done === null || ctx.recent.has(t.id));
  const byDay = useMemo(() => {
    const m = new Map<string, Entry<Task>[]>();
    for (const t of tasks) {
      if (!t.data.due) continue;
      if (t.data.done !== null && !ctx.recent.has(t.id) && !(t.data.time && days.includes(t.data.due))) continue;
      const list = m.get(t.data.due) ?? [];
      list.push(t);
      m.set(t.data.due, list);
    }
    return m;
  }, [tasks, days, ctx.recent]);
  const unscheduled = open.filter((t) => !t.data.due);

  // Keep the selected weekday in view when rotating a phone or changing weeks.
  const selectedDay = useRef<HTMLSpanElement>(null);
  function revealDay() {
    const grid = scroller.current;
    const day = selectedDay.current;
    if (!grid || !day) return;
    const offset = day.getBoundingClientRect().left - grid.getBoundingClientRect().left;
    grid.scrollLeft += offset - (grid.clientWidth + 56 - day.offsetWidth) / 2;
  }
  useLayoutEffect(() => {
    const grid = scroller.current;
    if (mode !== "week" || !grid) return;
    const observer = new ResizeObserver(revealDay);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [mode, anchor]);

  // Open on the working day, not midnight.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = HOUR * 8 - 8;
  }, [mode]);

  useEffect(() => {
    if (!drag) return;
    const stop = (e: TouchEvent) => e.preventDefault();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setDrag(null));
    document.addEventListener("touchmove", stop, { passive: false });
    addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("touchmove", stop);
      removeEventListener("keydown", esc, true);
    };
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  const targetAt = (x: number, y: number, grab: number): Drag["target"] => {
    const el = document.elementFromPoint(x, y);
    const none = el?.closest<HTMLElement>("[data-notime]");
    if (none) return { day: none.dataset.notime!, min: null };
    const col = el?.closest<HTMLElement>("[data-day]");
    if (!col) return null;
    const r = col.getBoundingClientRect();
    const min = Math.min(24 * 60 - SNAP, Math.max(0, snap(((y - r.top) / HOUR) * 60 - grab)));
    return { day: col.dataset.day!, min };
  };

  const begin = (p: NonNullable<typeof press.current>) => {
    moved.current = true;
    try {
      p.el.setPointerCapture(p.pointer);
    } catch {
      /* gone */
    }
    setDrag({ kind: p.kind, id: p.id, grab: p.grab, startY: p.y, est: p.est, x: p.x, y: p.y, target: null });
  };

  const handlers = (id: string, kind: Drag["kind"], grabFrom: number | null, est: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      moved.current = false;
      const r = e.currentTarget.getBoundingClientRect();
      const grab = grabFrom === null ? 0 : snap(((e.clientY - r.top) / HOUR) * 60);
      const p = { kind, id, grab, est, x: e.clientX, y: e.clientY, touch: e.pointerType !== "mouse", el: e.currentTarget, pointer: e.pointerId } as NonNullable<typeof press.current>;
      if (p.touch) p.timer = setTimeout(() => (navigator.vibrate?.(10), begin(p)), 350);
      press.current = p;
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p) return;
      const d = dragRef.current;
      if (d) {
        const target = d.kind === "move" ? targetAt(e.clientX, e.clientY, d.grab) : null;
        setDrag({ ...d, x: e.clientX, y: e.clientY, target });
        return;
      }
      const far = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (p.touch && far > 8) {
        clearTimeout(p.timer);
        press.current = null;
      } else if (!p.touch && far > 4) begin(p);
    },
    onPointerUp: () => {
      clearTimeout(press.current?.timer);
      press.current = null;
      const d = dragRef.current;
      if (d?.kind === "move" && d.target) onSchedule(d.id, d.target.day, d.target.min === null ? null : toTime(d.target.min));
      if (d?.kind === "resize") onEstimate(d.id, Math.max(SNAP, snap(d.est + ((d.y - d.startY) / HOUR) * 60)));
      setDrag(null);
    },
    onPointerCancel: () => {
      clearTimeout(press.current?.timer);
      press.current = null;
      setDrag(null);
    },
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      if (moved.current) return void (moved.current = false);
      if (kind === "move") ctx.onOpen(id);
    },
  });

  const dragged = drag ? tasks.find((t) => t.id === drag.id) : undefined;
  const status = drag?.kind === "move" && drag.target ? `Moving to ${rangeTitle("day", [drag.target.day], drag.target.day)}${drag.target.min !== null ? `, ${timeLabel(toTime(drag.target.min))}` : ", no time"} · Esc to cancel` : drag?.kind === "resize" ? `Estimate ${durationLabel(Math.max(SNAP, snap(drag.est + ((drag.y - drag.startY) / HOUR) * 60)))}` : "";

  const cols = days.length;
  return {
    __model: true as const,
    today,
    ctx,
    mode,
    anchor,
    drag,
    stackOpen,
    setStackOpen,
    scroller,
    days,
    byDay,
    unscheduled,
    selectedDay,
    handlers,
    dragged,
    cols,
    status,
    setAnchor,
    setMode,
    step,
    revealDay,
    phone,
  };
}

export type CalendarModel = Extract<ReturnType<typeof useCalendarController>, { __model: true }>;
