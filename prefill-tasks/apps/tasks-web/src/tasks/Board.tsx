import { useEffect, useRef, useState } from "react";
import type { ColumnControls } from "./Columns";
import { TaskDialog } from "./TaskDialog";
import { repeatLabel } from "./when";
import { dueLabel, durationLabel, timeLabel } from "./dates";
import { Plus, Tick, PriorityBars, Bell, CalendarDays, Hourglass, Paperclip, Repeat } from "./pixels";
import type { RowContext } from "./TaskRow";
import type { Entry, Section, Task } from "./types";
import { bySection, minutesLeft } from "./views";
import { CompletionBurst } from "./Celebration";

type Drag = { id: string; x: number; y: number; dx: number; dy: number; w: number; over: { section: string | null; index: number } | null };
type Press = { id: string; x: number; y: number; el: HTMLElement; touch: boolean; timer?: ReturnType<typeof setTimeout>; pointer: number };

/**
 * A list as a board: its sections are the columns, so switching between list and board keeps the
 * order. Drag a card to move it (on touch, press and hold first), or set its section in details.
 */
export function Board({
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
  const scroller = useRef<HTMLDivElement>(null);
  const [nav, setNav] = useState({ left: false, right: false });
  const [hint, setHint] = useState(() => {
    try {
      return localStorage.getItem("prefill-tasks-board-hint") !== "0";
    } catch {
      return true;
    }
  });
  const dismissHint = () => {
    setHint(false);
    try {
      localStorage.setItem("prefill-tasks-board-hint", "0");
    } catch {
      /* private mode */
    }
  };
  const measureNav = () => {
    const el = scroller.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setNav((n) => (n.left === left && n.right === right ? n : { left, right }));
  };
  useEffect(() => {
    measureNav();
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(measureNav);
    ro.observe(el);
    addEventListener("resize", measureNav);
    return () => {
      ro.disconnect();
      removeEventListener("resize", measureNav);
    };
  }, [columns.length]);
  const scrollBy = (dir: -1 | 1) => {
    const el = scroller.current;
    if (!el) return;
    const first = el.children[0];
    const second = el.children[1];
    if (!first || !second) return;
    const step = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  };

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

  return (
    <div className="kanban flex min-h-0 flex-col gap-3">
      <div className="board-nav flex min-h-8 flex-wrap items-center gap-2 max-md:px-4">
        <p role="status" className="font-mono text-[12px] text-muted">
          {drag?.over ? `Moving to ${colName(drag.over.section)} · Esc to cancel` : moving ? `Move column to ${colName(moving.to)}` : ""}
        </p>
        {columns.length > 1 && <div className="ml-auto flex items-center gap-1.5">
          <span className="font-mono text-[11px] text-muted">
            {columns.length} {columns.length === 1 ? "column" : "columns"}
          </span>
          <button type="button" className="board-scroll-btn" aria-label="Scroll columns left" title="Previous columns" disabled={!nav.left} onClick={() => scrollBy(-1)}>
            ‹
          </button>
          <button type="button" className="board-scroll-btn" aria-label="Scroll columns right" title="More columns" disabled={!nav.right} onClick={() => scrollBy(1)}>
            ›
          </button>
        </div>}
      </div>
      {hint && (
        <div className="board-hint mx-10 max-lg:mx-6 max-md:mx-4">
          <span>Hold a card to drag it, or use ••• to move it.</span>
          <button type="button" onClick={dismissHint}>
            Got it
          </button>
        </div>
      )}
      <div ref={scroller} onScroll={measureNav} className="board-scroll -mx-10 flex scroll-px-10 max-lg:scroll-px-6 max-md:scroll-px-4 snap-x items-start gap-4 overflow-x-auto px-10 pb-4 max-lg:-mx-6 max-lg:px-6 max-md:mx-0 max-md:gap-3 max-md:px-4">
        {columns.map(({ section, tasks: columnTasks }) => {
          const id = section?.id ?? null;
          const over = drag?.over && drag.over.section === id ? drag.over.index : -1;
          let n = 0;
          const left = minutesLeft(columnTasks);
          const openCount = columnTasks.filter((t) => t.data.done === null).length;
          const doneCount = columnTasks.length - openCount;
          return (
            <section
              key={id ?? "all"}
              id={"section-" + id}
              data-target={moving?.to === id}
              data-col={id ?? ""}
              aria-label={colName(id)}
              className="board-column flex min-w-[208px] flex-1 basis-0 snap-start flex-col border border-ink data-[target=true]:outline-2 data-[target=true]:-outline-offset-4 bg-[color-mix(in_srgb,var(--color-ink)_3%,var(--color-paper))] max-md:min-w-[78vw] max-md:max-w-[78vw] max-md:basis-auto max-md:flex-none"
            >
              <div className="flex items-center border-b border-hair px-1 py-1">
                {id && sections.length > 1 && (
                  <span
                    aria-hidden
                    title="Drag to reorder"
                    className="grid h-10 w-6 touch-none cursor-grab select-none place-items-center text-muted"
                    onPointerDown={(e) => {
                      if (e.button === 0) {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setMoving({ from: id, to: id });
                      }
                    }}
                    onPointerMove={(e) => {
                      if (!moving) return;
                      const to = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-col]")?.dataset.col;
                      if (to && to !== moving.to) setMoving({ ...moving, to });
                    }}
                    onPointerCancel={() => setMoving(null)}
                    onPointerUp={() => {
                      if (moving && moving.from !== moving.to)
                        controls.move(
                          moving.from,
                          sections.findIndex((x) => x.id === moving.to),
                        );
                      setMoving(null);
                    }}
                  >
                    ⠿
                  </span>
                )}
                <h2 className="flex min-w-0 flex-1 items-center gap-1.5 pl-1 text-sm font-semibold">
                  <button title="Rename column" onClick={() => controls.open("rename", id)} className="truncate py-2 hover:underline">
                    {colName(id)}
                  </button>
                  <span
                    title={`${openCount} open${doneCount ? `, ${doneCount} done` : ""}`}
                    className="flex items-baseline gap-1 font-mono text-xs font-normal text-muted"
                  >
                    {openCount}
                    {doneCount > 0 && <span className="text-[11px]">+{doneCount} done</span>}
                  </span>
                </h2>
                <button
                  aria-label={"Add task to " + colName(id)}
                  onClick={() => onAdd(id)}
                  className="grid size-9 place-items-center hover:bg-hair max-md:size-11"
                >
                  <Plus />
                </button>
                {controls.options(section)}
              </div>
              {left > 0 && <p className="px-3 pt-2 font-mono text-xs text-muted">{durationLabel(left)} left</p>}
              <ul className="flex min-h-[60px] flex-col gap-2 p-2">
                {!columnTasks.length && over < 0 && <li className="border border-dashed border-hair px-2 py-4 text-center text-sm text-muted">Drop a task here</li>}
                {columnTasks.map((t) => {
                  // The card being dragged keeps its place (it holds the pointer) but fades.
                  const mine = t.id === drag?.id;
                  const here = !mine && over === n++;
                  return (
                    <li key={t.id} className={mine ? "opacity-30" : ""}>
                      {here && <DropHere />}
                      <div className="relative">
                        <Card task={t} ctx={ctx} {...handlers(t.id)} />
                        <button
                          className="absolute right-px top-px grid size-9 place-items-center text-xs hover:bg-hair max-md:size-10"
                          aria-label={"Actions for " + t.data.title}
                          onClick={() => {
                            setConfirm(false);
                            setMenu(t.id);
                          }}
                        >
                          •••
                        </button>
                      </div>
                    </li>
                  );
                })}
                {over >= 0 && over === columnTasks.filter((t) => t.id !== drag?.id).length && <DropHere />}
              </ul>
              <button
                type="button"
                onClick={() => onAdd(id)}
                className="flex items-center gap-2 border-t border-hair px-3 py-2.5 text-left text-[13.5px] text-muted hover:text-ink"
              >
                <Plus /> Add a task
              </button>
            </section>
          );
        })}
      </div>
      {selected && (
        <TaskDialog label="Task actions" onClose={() => setMenu(null)}>
          <h2 className="break-words border-b border-hair p-4 font-semibold">{selected.data.title}</h2>
          {confirm ? (
            <div className="p-4">
              <p>Delete this task?</p>
              <div className="mt-4 flex justify-end gap-2">
                <button className="nbtn" onClick={() => setMenu(null)}>
                  Cancel
                </button>
                <button
                  className="nbtn solid"
                  onClick={() => {
                    setMenu(null);
                    onDelete(selected.id);
                  }}
                >
                  Delete task
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                className={action}
                onClick={() => {
                  setMenu(null);
                  ctx.onOpen(selected.id);
                }}
              >
                Edit task
              </button>
              <button
                className={action}
                onClick={() => {
                  setMenu(null);
                  ctx.onToggle(selected.id);
                }}
              >
                {selected.data.done === null ? "Complete task" : "Reopen task"}
              </button>
              <button
                className={action}
                onClick={() => {
                  setMenu(null);
                  onSchedule(selected.id);
                }}
              >
                Schedule
              </button>
              {sections.length > 0 && (
                <label className="flex items-center gap-3 px-4 py-2 text-sm">
                  Move to
                  <select
                    aria-label="Move to"
                    className="h-10 min-w-0 flex-1 border border-hair bg-card px-2"
                    value={columns.find((c) => c.tasks.includes(selected))?.section?.id}
                    onChange={(e) => {
                      onMove(selected.id, e.target.value, 0);
                      setMenu(null);
                      document.getElementById("section-" + e.target.value)?.scrollIntoView({ block: "nearest", inline: "nearest" });
                    }}
                  >
                    {sections.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                className={action}
                onClick={() => {
                  setMenu(null);
                  onDuplicate(selected.id);
                }}
              >
                Duplicate
              </button>
              <button className={action} onClick={() => setConfirm(true)}>
                Delete task
              </button>
              <button className={action + " border-t border-hair"} onClick={() => setMenu(null)}>
                Cancel
              </button>
            </>
          )}
        </TaskDialog>
      )}
      {dragging && drag && (
        <div aria-hidden className="task-drag-lift pointer-events-none fixed z-50 rotate-[1.5deg]" style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.w }}>
          <Card task={dragging} ctx={ctx} lifted />
        </div>
      )}
    </div>
  );
}

function DropHere() {
  return <div className="task-drop-here mb-2 flex h-10 items-center justify-center border border-dashed border-ink font-mono text-[11.5px] text-muted">Drop here</div>;
}

function Card({ task, ctx, lifted, ...rest }: { task: Entry<Task>; ctx: RowContext; lifted?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  const t = task.data;
  const done = t.done !== null;
  const justDone = done && ctx.recent.has(task.id);
  const late = !done && t.due !== null && t.due < ctx.today;
  const subDone = t.subtasks.filter((s) => s.done).length;
  const selected = ctx.selected === task.id;
  return (
    <div
      data-card={task.id}
      data-done={done}
      data-just-done={justDone || undefined}
      role="button"
      tabIndex={0}
      aria-label={t.title || "Untitled"}
      onKeyDown={(e) => {
        if (e.key === "Enter") ctx.onOpen(task.id);
        if (e.key === " ") (e.preventDefault(), ctx.onToggle(task.id));
      }}
      onFocus={() => ctx.onSelect(task.id)}
      className={`board-card cursor-grab select-none border border-ink bg-card px-3 py-2.5 text-left [-webkit-touch-callout:none] ${done ? "bg-paper" : ""} ${lifted ? "shadow-[4px_4px_0_var(--color-ink)]" : "hover:shadow-[2px_2px_0_var(--color-ink)]"} ${selected ? "outline outline-2 outline-offset-1 outline-ink" : ""}`}
      {...rest}
    >
      <div className="flex items-start gap-2.5 pr-7">
        <span className="relative mt-[2px] flex flex-none items-center justify-center">
          <button
            type="button"
            data-nodrag
            onKeyDown={(e) => e.stopPropagation()}
            aria-label={`${done ? "Reopen" : "Complete"} ${t.title || "task"}`}
            aria-pressed={done}
            className="cb small"
            onClick={(e) => (e.stopPropagation(), ctx.onToggle(task.id))}
          >
            {done && <Tick />}
          </button>
          {justDone && <CompletionBurst variant="card" />}
        </span>
        <span className={`min-w-0 flex-1 break-words text-[14px] leading-[1.35] ${done ? "struck" : ""}`}>{t.title || "Untitled"}</span>
      </div>
      {(t.priority || t.repeat || t.remind !== null || t.tags.length > 0 || t.due || t.subtasks.length > 0 || t.estimate || t.files.length > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-[26px] font-mono text-[11px] text-muted">
          {t.due && (
            <span className={`meta-pill due ${late ? "late" : ""}`} title={`Due ${dueLabel(t.due, ctx.today)}`}>
              <CalendarDays size={11} />
              {late ? `Overdue · ${dueLabel(t.due, ctx.today)}` : dueLabel(t.due, ctx.today)}
            </span>
          )}
          {t.time && (
            <span className="meta-pill time" title="Scheduled time">
              {timeLabel(t.time)}
            </span>
          )}
          {t.priority > 0 && (
            <span className="meta-pill priority" data-level={t.priority} title={`Priority ${t.priority} of 3`}>
              <PriorityBars level={t.priority} size={11} />P{t.priority}
            </span>
          )}
          {t.remind !== null && (
            <span className="meta-pill reminder" title="Has a reminder">
              <Bell size={11} />
            </span>
          )}
          {t.repeat && (
            <span className="meta-pill repeat" title={`Repeats ${repeatLabel(t.repeat, t.due)}`}>
              <Repeat size={11} />
            </span>
          )}
          {t.estimate ? (
            <span className="meta-pill estimate" title={`Estimate ${durationLabel(t.estimate)}`}>
              <Hourglass size={11} />
              {durationLabel(t.estimate).replace(" min", "m")}
            </span>
          ) : null}
          {t.subtasks.length > 0 && (
            <span className="meta-pill" title="Subtasks">
              {`${subDone}/${t.subtasks.length}`}
            </span>
          )}
          {t.files.length > 0 && (
            <span className="meta-pill" title="Attached files">
              <Paperclip size={11} />
              {t.files.length}
            </span>
          )}
          {!ctx.hideTags && t.tags.map((g) => <span key={g} className="meta-pill tag">{`#${g}`}</span>)}
        </div>
      )}
    </div>
  );
}
