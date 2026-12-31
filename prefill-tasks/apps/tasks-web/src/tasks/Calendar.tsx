import { ChevronDown } from "../../../../../prefill-web/src/shared/ChevronDown";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addDays, dayKey, durationLabel, parseDay, startOfWeek, timeLabel, weekdayLetters } from "./dates";
import { Chevron } from "./pixels";
import type { RowContext } from "./TaskRow";
import type { Entry, Task } from "./types";
import { minutesLeft } from "./views";

export type CalendarMode = "day" | "week" | "month";

const HOUR = 48; // px per hour
const SNAP = 15; // minutes
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const toTime = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const snap = (min: number) => Math.round(min / SNAP) * SNAP;
const blockLength = (t: Task) => Math.max(SNAP, t.estimate ?? 30);

/** "7 to 13 December", "28 December to 3 January", "Friday 11 December", "December 2026". */
function rangeTitle(mode: CalendarMode, days: string[], anchor: string): string {
  const a = parseDay(days[0]);
  const b = parseDay(days[days.length - 1]);
  if (mode === "month") {
    const d = parseDay(anchor);
    return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }
  if (mode === "day") return `${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][a.getDay()]} ${a.getDate()} ${MONTHS[a.getMonth()]}`;
  return a.getMonth() === b.getMonth() ? `${a.getDate()} to ${b.getDate()} ${MONTHS[b.getMonth()]}` : `${a.getDate()} ${MONTHS[a.getMonth()]} to ${b.getDate()} ${MONTHS[b.getMonth()]}`;
}

type Cluster = { start: number; end: number; ids: string[]; lanes: number };

/**
 * Works out overlapping blocks for one day. Blocks that can sit side by side keep their lanes;
 * a cluster with more lanes than fit in a narrow column is collapsed into a "N tasks" stack
 * that opens a readable popover instead of shrinking every title to a single letter.
 */
function arrange(tasks: Entry<Task>[]): { lanes: Map<string, { lane: number; of: number }>; clusters: Cluster[]; stacked: Set<string> } {
  const out = new Map<string, { lane: number; of: number }>();
  const clusters: Cluster[] = [];
  const stacked = new Set<string>();
  const sorted = [...tasks].sort((a, b) => toMin(a.data.time!) - toMin(b.data.time!) || blockLength(b.data) - blockLength(a.data));
  let group: { id: string; start: number; end: number; lane: number }[] = [];
  let groupEnd = -1;
  const close = () => {
    if (!group.length) return;
    const lanes = Math.max(1, ...group.map((g) => g.lane + 1));
    for (const g of group) out.set(g.id, { lane: g.lane, of: lanes });
    const start = Math.min(...group.map((g) => g.start));
    const end = Math.max(...group.map((g) => g.end));
    clusters.push({ start, end, ids: group.map((g) => g.id), lanes });
    if (lanes > 1) for (const g of group) stacked.add(g.id);
    group = [];
  };
  for (const t of sorted) {
    const start = toMin(t.data.time!);
    const end = start + blockLength(t.data);
    if (start >= groupEnd) close();
    const taken = new Set(group.filter((g) => g.end > start).map((g) => g.lane));
    let lane = 0;
    while (taken.has(lane)) lane++;
    group.push({ id: t.id, start, end, lane });
    groupEnd = Math.max(groupEnd, end);
  }
  close();
  return { lanes: out, clusters, stacked };
}

type Drag = {
  kind: "move" | "resize";
  id: string;
  /** Minutes between the block's start and where it was grabbed. */
  grab: number;
  startY: number;
  est: number;
  x: number;
  y: number;
  target: { day: string; min: number | null } | null;
};

/**
 * A view of the tasks, not a second calendar: a block sits at its task's due day and time and is
 * as tall as its estimate. Moving a block changes the due time; its bottom edge, the estimate.
 */
export function Calendar({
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

  const previousLabel = `Previous ${mode}`;
  const nextLabel = `Next ${mode}`;
  const header = (
    <div className="calendar-toolbar flex flex-wrap items-center gap-3 max-md:gap-2 max-md:px-3 max-md:justify-between max-md:[&_button]:h-10 max-md:[&_button]:px-2">
      <h1 className="mr-auto text-[28px] font-semibold tracking-[-.02em] max-sm:w-full max-md:text-[22px]">{rangeTitle(mode, days, anchor)}</h1>
      <div className="flex border border-ink">
        <button type="button" aria-label={previousLabel} title={previousLabel} onClick={() => step(-1)} className="grid h-[30px] w-9 place-items-center [&>svg]:rotate-180">
          <Chevron />
        </button>
        <button type="button" onClick={() => anchor === today ? revealDay() : setAnchor(today)} className="h-[30px] border-x border-ink px-3 text-[13px] font-medium">
          Today
        </button>
        <button type="button" aria-label={nextLabel} title={nextLabel} onClick={() => step(1)} className="grid h-[30px] w-9 place-items-center">
          <Chevron />
        </button>
      </div>
      <div role="group" aria-label="Calendar view" className="flex border border-ink font-mono text-[12px] [&>button]:h-[30px] [&>button]:px-3 [&>button+button]:border-l [&>button+button]:border-ink [&>button[aria-pressed=true]]:bg-ink [&>button[aria-pressed=true]]:text-paper">
        {(["day", "week", "month"] as const).map((m) => (
          <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
            {m[0].toUpperCase() + m.slice(1)}
          </button>
        ))}
      </div>
      {!phone && (
        <span className="flex items-center gap-1 font-mono text-[12px] text-muted pointer-coarse:hidden">
          <span className="kbd">G</span> then <span className="kbd">C</span>
        </span>
      )}
    </div>
  );

  const side = (
    <aside aria-labelledby="unsched-h" className="calendar-unscheduled flex w-[260px] flex-none flex-col border border-ink bg-card max-xl:w-full">
      <h2 id="unsched-h" className="flex items-center gap-2 border-b border-hair px-3 py-2.5 text-[13.5px] font-semibold">
        Not scheduled
        <span className="font-mono text-[12px] font-normal text-muted">{`${unscheduled.length}${minutesLeft(unscheduled) ? ` · ${durationLabel(minutesLeft(unscheduled))}` : ""}`}</span>
      </h2>
      <p className="px-3 pt-2 font-mono text-[11.5px] text-muted">{phone ? "Press and hold one, then drag it onto a day." : "Drag one onto the week to give it a time."}</p>
      <ul className="flex flex-col gap-1.5 overflow-y-auto p-2 max-xl:max-h-[220px]">
        {unscheduled.map((t) => (
          <li key={t.id}>
            <div
              role="button"
              tabIndex={0}
              {...handlers(t.id, "move", null, blockLength(t.data))}
              onKeyDown={(e) => e.key === "Enter" && ctx.onOpen(t.id)}
              className={`flex cursor-grab select-none items-center gap-2 border border-ink bg-card px-2.5 py-2 text-[13.5px] [-webkit-touch-callout:none] ${drag?.id === t.id ? "opacity-30" : ""}`}
            >
              <span className="min-w-0 flex-1 truncate">{t.data.title || "Untitled"}</span>
              {t.data.estimate ? <span className="font-mono text-[11.5px] text-muted">{durationLabel(t.data.estimate).replace(" min", "m")}</span> : null}
            </div>
          </li>
        ))}
        {unscheduled.length === 0 && <li className="px-1 py-2 text-[13px] text-muted">Everything has a day.</li>}
      </ul>
    </aside>
  );

  if (mode === "month") {
    const month = anchor.slice(0, 7);
    return (
      <>
        {header}
        <div className="calendar-surface border border-ink bg-card max-md:mx-4">
          <div className="grid grid-cols-7 border-b border-hair font-mono text-[11.5px] text-muted">
            {weekdayLetters().map((d, i) => (
              <span key={i} className="px-2 py-1.5">
                {d}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {days.map((d) => {
              const list = (byDay.get(d) ?? []).filter((t) => t.data.done === null);
              const out = !d.startsWith(month);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => (setAnchor(d), setMode("day"))}
                  aria-label={`${rangeTitle("day", [d], d)}, ${list.length} ${list.length === 1 ? "task" : "tasks"}`}
                  className={`flex min-h-[92px] flex-col gap-1 border-b border-r border-row p-1.5 text-left align-top max-md:min-h-[64px] ${out ? "bg-paper text-muted" : ""}`}
                >
                  <span className={`font-mono text-[12px] ${d === today ? "bg-ink px-1 text-paper" : ""}`}>{parseDay(d).getDate()}</span>
                  {!phone &&
                    list.slice(0, 3).map((t) => (
                      <span key={t.id} className="truncate text-[12px] leading-tight">
                        {t.data.time ? <span className="font-mono text-muted">{`${timeLabel(t.data.time)} `}</span> : null}
                        {t.data.title || "Untitled"}
                      </span>
                    ))}
                  {phone && list.length > 0 && <span className={`lv-${Math.min(3, list.length >= 5 ? 3 : list.length >= 3 ? 2 : 1)} size-2`} />}
                  {!phone && list.length > 3 && <span className="font-mono text-[11px] text-muted">{`+${list.length - 3} more`}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </>
    );
  }

  const cols = days.length;
  return (
    <>
      {header}
      <p role="status" className="-mt-4 h-4 empty:hidden font-mono text-[12px] text-muted max-md:px-4">
        {status}
      </p>
      <div className="flex items-start gap-5 max-xl:flex-col">
        <div className="calendar-surface min-w-0 flex-1 border border-ink bg-card max-xl:w-full max-md:border-x-0">
          <div ref={scroller} className="max-h-[calc(min(65dvh,720px)+72px)] overflow-auto">
            <div className={mode === "week" ? "min-w-[680px]" : ""}>
              <div className="sticky top-0 z-30 bg-card">
              {/* day heads */}
              <div className="grid border-b border-hair" style={{ gridTemplateColumns: `56px repeat(${cols}, minmax(0,1fr))` }}>
                <span className="sticky left-0 z-10 bg-card" />
                {days.map((d) => (
                  <span key={d} ref={d === anchor ? selectedDay : null} aria-current={d === today ? "date" : undefined} className={`flex items-baseline gap-1.5 border-l border-row px-2 py-1.5 ${d === today ? "font-semibold" : ""}`}>
                    <span className="font-mono text-[11.5px] text-muted">{WEEKDAY[parseDay(d).getDay()]}</span>
                    <span className={`text-[14px] ${d === today ? "bg-ink px-1 text-paper" : ""}`}>{parseDay(d).getDate()}</span>
                  </span>
                ))}
              </div>
              {/* no time */}
              <div className="grid border-b border-ink" style={{ gridTemplateColumns: `56px repeat(${cols}, minmax(0,1fr))` }}>
                <span className="sticky left-0 z-10 bg-card px-1.5 py-1.5 font-mono text-[10.5px] leading-tight text-muted">No time</span>
                {days.map((d) => {
                  const list = (byDay.get(d) ?? []).filter((t) => !t.data.time && (t.data.done === null || ctx.recent.has(t.id)));
                  const hot = drag?.target?.day === d && drag.target.min === null;
                  return (
                    <div key={d} data-notime={d} className={`flex min-h-9 flex-col gap-1 border-l border-row p-1 ${hot ? "bg-[color-mix(in_srgb,var(--color-ink)_8%,transparent)]" : ""}`}>
                      {list.map((t) => (
                        <div
                          key={t.id}
                          role="button"
                          tabIndex={0}
                          {...handlers(t.id, "move", null, blockLength(t.data))}
                          onKeyDown={(e) => e.key === "Enter" && ctx.onOpen(t.id)}
                          title={t.data.title || "Untitled"}
                          className={`cursor-grab select-none truncate border border-ink bg-paper px-1.5 py-0.5 text-[12px] [-webkit-touch-callout:none] ${drag?.id === t.id ? "opacity-30" : ""}`}
                        >
                          {t.data.title || "Untitled"}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
              {/* hours */}
              </div>
                <div className="relative grid" style={{ gridTemplateColumns: `56px repeat(${cols}, minmax(0,1fr))`, height: HOUR * 24 }}>
                  <div className="sticky left-0 z-20 bg-card">
                    {Array.from({ length: 24 }, (_, h) => (
                      <span key={h} className="absolute right-2 -translate-y-1/2 font-mono text-[10.5px] text-muted" style={{ top: h * HOUR }}>
                        {h === 0 ? "" : timeLabel(toTime(h * 60)).replace(":00", "")}
                      </span>
                    ))}
                  </div>
                  {days.map((d, dayIndex) => {
                    const timed = (byDay.get(d) ?? []).filter((t) => t.data.time);
                    const { lanes: lane, clusters, stacked } = arrange(timed);
                    const now = d === today ? new Date() : null;
                    return (
                      <div key={d} data-day={d} className="relative border-l border-row [background:repeating-linear-gradient(to_bottom,transparent_0,transparent_47px,var(--color-row)_47px,var(--color-row)_48px)]">
                        {now && <div aria-hidden className="absolute inset-x-0 z-10 h-0.5 bg-ink" style={{ top: ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR }} />}
                        {clusters.filter((c) => c.lanes > 1).map((c) => {
                          const key = `${d}:${c.start}`;
                          const open = stackOpen === key;
                          const stackTasks = c.ids.map((id) => timed.find((t) => t.id === id)).filter((t): t is Entry<Task> => !!t);
                          const top = (c.start / 60) * HOUR + 1;
                          const height = Math.max(36, ((c.end - c.start) / 60) * HOUR - 2);
                          return (
                            <Fragment key={key}>
                              <button
                                type="button"
                                className="board-stack"
                                style={{ top, height, left: 3, right: 3 }}
                                aria-expanded={open}
                                aria-label={`${stackTasks.length} overlapping tasks, ${timeLabel(toTime(c.start))} to ${timeLabel(toTime(c.end))}. Show them`}
                                title="Several tasks overlap here. Click to read them."
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setStackOpen(open ? null : key);
                                }}
                              >
                                <span className="flex items-center justify-between gap-1 text-[12px] leading-tight font-semibold">
                                  <span>{stackTasks.length} tasks</span>
                                  <ChevronDown size={14} className={open ? "rotate-180" : ""} />
                                </span>
                                <span className="truncate font-mono text-[10px] text-muted">
                                  {timeLabel(toTime(c.start))}–{timeLabel(toTime(c.end))}
                                </span>
                              </button>
                              {open && (
                                <div
                                  role="dialog"
                                  aria-label={`${stackTasks.length} tasks at ${timeLabel(toTime(c.start))}`}
                                  className={`board-stack-pop top-0 ${dayIndex >= cols - 2 ? "right-0" : "left-0"}`}
                                  style={{ marginTop: top }}
                                >
                                  <div className="flex items-center justify-between gap-2 px-1.5 pb-1 font-mono text-[10.5px] text-muted">
                                    <span className="truncate">
                                      {timeLabel(toTime(c.start))}–{timeLabel(toTime(c.end))}
                                    </span>
                                    <button type="button" aria-label="Close task stack" className="size-6 shrink-0 text-[13px] text-ink" onClick={() => setStackOpen(null)}>
                                      ×
                                    </button>
                                  </div>
                                  {stackTasks.map((t) => (
                                    <button
                                      key={t.id}
                                      type="button"
                                      onClick={() => {
                                        setStackOpen(null);
                                        ctx.onOpen(t.id);
                                      }}
                                    >
                                      <span className={`truncate font-medium ${t.data.done !== null ? "struck text-muted" : ""}`}>{t.data.title || "Untitled"}</span>
                                      <span className="truncate font-mono text-[10.5px] text-muted">
                                        {timeLabel(t.data.time!)} · {durationLabel(blockLength(t.data))}
                                        {t.data.done !== null ? " · done" : ""}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </Fragment>
                          );
                        })}
                        {timed.filter((t) => !stacked.has(t.id)).map((t) => {
                          const start = toMin(t.data.time!);
                          const resizing = drag?.kind === "resize" && drag.id === t.id;
                          const len = resizing ? Math.max(SNAP, snap(drag.est + ((drag.y - drag.startY) / HOUR) * 60)) : blockLength(t.data);
                          const { lane: l, of } = lane.get(t.id) ?? { lane: 0, of: 1 };
                          const done = t.data.done !== null;
                          return (
                            <div
                              key={t.id}
                              role="button"
                              tabIndex={0}
                              aria-label={`${t.data.title || "Untitled"}, ${timeLabel(t.data.time!)}${t.data.estimate ? `, ${durationLabel(t.data.estimate)}` : ""}`}
                              title={t.data.title || "Untitled"}
                              {...handlers(t.id, "move", start, blockLength(t.data))}
                              onKeyDown={(e) => e.key === "Enter" && ctx.onOpen(t.id)}
                              className={`absolute cursor-grab select-none overflow-hidden border border-ink px-1.5 py-1 text-left [-webkit-touch-callout:none] ${done ? "bg-paper text-muted" : "bg-card shadow-[2px_2px_0_var(--color-ink)]"} ${drag?.kind === "move" && drag.id === t.id ? "opacity-30" : ""} ${ctx.selected === t.id ? "outline outline-2 outline-ink" : ""}`}
                              style={{ top: (start / 60) * HOUR + 1, height: Math.max(20, (len / 60) * HOUR - 2), left: `calc(${(l / of) * 100}% + 2px)`, width: `calc(${100 / of}% - 4px)` }}
                            >
                              <span className={`block truncate text-[12.5px] font-medium leading-tight ${done ? "struck" : ""}`}>{t.data.title || "Untitled"}</span>
                              {len >= 45 && <span className="block truncate font-mono text-[10.5px] text-muted">{`${timeLabel(t.data.time!)}${t.data.estimate || resizing ? ` · ${durationLabel(len)}` : ""}`}</span>}
                              {!done && <span aria-hidden {...handlers(t.id, "resize", null, blockLength(t.data))} className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize" />}
                            </div>
                          );
                        })}
                        {drag?.kind === "move" && drag.target?.day === d && drag.target.min !== null && dragged && (
                          <div aria-hidden className="pointer-events-none absolute inset-x-0.5 border border-dashed border-ink bg-[color-mix(in_srgb,var(--color-ink)_8%,transparent)] px-1.5 py-1 text-[12px]" style={{ top: (drag.target.min / 60) * HOUR, height: (blockLength(dragged.data) / 60) * HOUR }}>
                            {timeLabel(toTime(drag.target.min))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
            </div>
          </div>
        </div>
        {unscheduled.length > 0 && side}
      </div>
    </>
  );
}
