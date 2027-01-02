import { Chevron } from "./pixels";
import { durationLabel, parseDay, timeLabel, weekdayLetters } from "./dates";
import { blockLength, rangeTitle } from "./calendarLayout";
import { minutesLeft } from "./views";
import type { CalendarModel } from "./useCalendarController";

export function CalendarHeader({ c }: { c: CalendarModel }) {
  const { mode, days, anchor, today, step, revealDay, setAnchor, setMode, phone } = c;
  const previousLabel = `Previous ${mode}`;
  const nextLabel = `Next ${mode}`;
  return (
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

}

export function CalendarSide({ c }: { c: CalendarModel }) {
  const { unscheduled, phone, handlers, ctx, drag } = c;
  return (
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

}

export function CalendarMonth({ c }: { c: CalendarModel }) {
  const { anchor, days, today, byDay, phone, setAnchor, setMode } = c;
    const month = anchor.slice(0, 7);
    return (
      <>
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
