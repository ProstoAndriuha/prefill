import type { Entry, Task } from "./types";
import { ChevronDown } from "../../../../../prefill-web/src/shared/ChevronDown";
import { Fragment } from "react";
import { durationLabel, parseDay, timeLabel } from "./dates";
import { CalendarSide } from "./CalendarParts";
import type { CalendarModel } from "./useCalendarController";
import { HOUR, SNAP, WEEKDAY, toMin, toTime, snap, blockLength, arrange } from "./useCalendarController";
export function TaskCalendarGrid({ c }: { c: CalendarModel }) {
  const {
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
  } = c;
  return (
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
        {unscheduled.length > 0 && <CalendarSide c={c} />}
      </div>
  );
}
