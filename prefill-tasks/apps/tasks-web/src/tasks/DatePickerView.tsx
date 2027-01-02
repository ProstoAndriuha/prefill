import { MONTHS, REPEATS, REMINDS, sameRepeat } from "./datePickerOptions";
import { TaskDialog } from "./TaskDialog";
import { addDays, parseDay, shortDate, timeLabel, weekdayLetters } from "./dates";
import { Back, Chevron } from "./pixels";
import type { Repeat } from "./types";
import { parseTime, remindLabel } from "./when";
import type { useDatePickerState } from "./useDatePickerState";
import { NotifyPrompt } from "./NotifyPrompt";

export function DatePickerView({ model }: { model: ReturnType<typeof useDatePickerState> }) {
  const { title, today, onClose, remindPicked, typed, setTyped, timeText, setTimeText, month, custom, setCustom, input, repeatRef, remindRef, parsed, shown, set, pickDay, first, invalidEnd, invalidTime, invalid, changeRepeat, submit, weeks, shiftMonth, picks, summary, onKey, seg } = model;
  const body = (
    <>
      <div className="border-b border-hair px-[18px] py-3">
        <p className="truncate text-[14px] font-semibold">{title || "Schedule task"}</p>
        <input
          ref={input}
          aria-label="Type a date"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={`Type a date, e.g. "fri 6pm"`}
          className="mt-1.5 w-full bg-transparent font-mono text-[13px] outline-none placeholder:text-muted"
        />
        {typed.trim() && !parsed && <p className="mt-1 font-mono text-[12px] text-muted">Not a date I can read yet.</p>}
      </div>
      <div className="grid grid-cols-[150px_1fr] max-md:grid-cols-1">
        <div className="flex flex-col border-r border-hair py-2 max-md:flex-row max-md:flex-wrap max-md:gap-2 max-md:border-b max-md:border-r-0 max-md:px-4 max-md:py-3">
          {picks.map(([label, d]) => (
            <button
              key={label}
              type="button"
              aria-pressed={shown.due === d}
              onClick={() => pickDay(d)}
              className="flex items-center justify-between px-[18px] py-2 text-left text-[14px] hover:bg-paper aria-pressed:font-semibold max-md:h-10 max-md:border max-md:border-ink max-md:bg-card max-md:px-3 max-md:aria-pressed:bg-ink max-md:aria-pressed:text-paper"
            >
              <span>{label}</span>
              <span className="font-mono text-[12px] text-muted max-md:hidden">
                {d
                  ? shortDate(d)
                      .split(" ")
                      .slice(0, d === today || d === addDays(today, 1) ? 1 : 2)
                      .join(" ")
                  : ""}
              </span>
            </button>
          ))}
        </div>
        <div className="px-[18px] py-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[14px] font-semibold">{`${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`}</span>
            <span className="flex">
              <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="grid size-8 place-items-center">
                <Back />
              </button>
              <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="grid size-8 place-items-center">
                <Chevron />
              </button>
            </span>
          </div>
          <div className="grid grid-cols-7 text-center font-mono text-[11px] text-muted">
            {weekdayLetters().map((d, i) => (
              <span key={i}>{d}</span>
            ))}
          </div>
          <div className="task-date-grid grid grid-cols-7 gap-0.5">
            {weeks.map((d) => (
              <button
                key={d}
                type="button"
                aria-label={shortDate(d)}
                aria-pressed={shown.due === d}
                onClick={() => pickDay(d)}
                className={`h-8 text-[13px] max-md:h-10 ${d.slice(0, 7) !== month ? "invisible" : ""} ${d < today ? "text-off" : ""} ${d === today ? "shadow-[inset_0_0_0_1px_var(--color-ink)]" : ""} aria-pressed:bg-ink aria-pressed:text-paper hover:bg-paper`}
              >
                {Number(d.slice(8))}
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label htmlFor="dp-time" className="font-mono text-[12px] text-muted">
              Time
            </label>
            <input
              id="dp-time"
              aria-invalid={invalidTime}
              value={parsed?.time ? timeLabel(parsed.time) : timeText}
              onChange={(e) => (set({ ...shown, due: shown.due ?? today }), setTyped(""), setTimeText(e.target.value))}
              onBlur={() => {
                const t = parseTime(timeText);
                if (t) setTimeText(timeLabel(t));
              }}
              placeholder="No time"
              className="h-8 w-28 border border-ink bg-card px-2 font-mono text-[13px] outline-none"
            />
            {invalidTime && (
              <span role="alert" className="text-xs">
                Try 9am or 14:30
              </span>
            )}
            {(timeText || parsed?.time) && (
              <button
                type="button"
                onClick={() => (set({ due: shown.due, time: null }), setTimeText(""), setTyped(""))}
                className="font-mono text-[12px] underline underline-offset-4"
              >
                No time
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 border-t border-hair px-[18px] py-3 max-md:grid-cols-1">
        <div>
          <p className="mb-1.5 text-[13px] font-semibold">
            Repeat <span className="kbd">R</span>
          </p>
          <div ref={repeatRef} role="group" aria-label="Repeat" className={`task-repeat-options ${seg}`}>
            {REPEATS.map((r) => (
              <button
                key={r.label}
                type="button"
                aria-pressed={!custom && sameRepeat(r.value, shown.repeat)}
                onClick={() => (setCustom(false), changeRepeat(r.value))}
              >
                {r.label}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={custom}
              onClick={() => (
                setCustom(true),
                requestAnimationFrame(() => repeatRef.current?.scrollIntoView({ block: "start" })),
                changeRepeat(shown.repeat ?? { every: 2, unit: "week" })
              )}
            >
              Custom
            </button>
          </div>
          {custom && shown.repeat && (
            <div className="mt-2 flex items-center gap-2 text-[13px]">
              Every
              <input
                aria-label="Every how many"
                type="number"
                min={1}
                max={99}
                value={shown.repeat.every}
                onChange={(e) => set({ repeat: { ...shown.repeat!, every: Math.max(1, Math.min(99, Number(e.target.value) || 1)), weekdays: false } })}
                className="h-8 w-14 border border-ink bg-card px-2 font-mono"
              />
              <select
                aria-label="Unit"
                value={shown.repeat.unit}
                onChange={(e) =>
                  set({ repeat: { ...shown.repeat!, unit: e.target.value as Repeat["unit"], weekdays: false, days: undefined, monthDay: undefined } })
                }
                className="h-8 border border-ink bg-card px-2"
              >
                <option value="day">days</option>
                <option value="week">weeks</option>
                <option value="month">months</option>
                <option value="year">years</option>
              </select>
            </div>
          )}
          {custom && shown.repeat && (
            <div className="mt-3 grid gap-2 text-[13px]">
              {shown.repeat.unit === "week" && (
                <div className="grid grid-cols-7 gap-1" role="group" aria-label="Repeat on">
                  {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((name, i) => {
                    const day = (i + 1) % 7;
                    const days = shown.repeat!.days ?? [parseDay(shown.due ?? today).getDay()];
                    const active = days.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-label={name}
                        aria-pressed={active}
                        className="h-9 border border-ink aria-pressed:bg-ink aria-pressed:text-paper"
                        onClick={() => {
                          const next = active ? days.filter((x) => x !== day) : [...days, day];
                          if (next.length) changeRepeat({ ...shown.repeat!, days: next });
                        }}
                      >
                        {name.slice(0, 2)}
                      </button>
                    );
                  })}
                </div>
              )}
              <label className="flex items-center justify-between">
                Starts
                <input
                  type="date"
                  className="h-9 border border-hair px-2"
                  value={shown.due ?? ""}
                  onChange={(e) => e.target.value && pickDay(e.target.value)}
                />
              </label>
              <label className="flex items-center justify-between">
                Ends
                <input
                  type="date"
                  className="h-9 border border-hair px-2"
                  min={first ?? today}
                  value={shown.repeat.until ?? ""}
                  onChange={(e) => changeRepeat({ ...shown.repeat!, until: e.target.value || undefined })}
                />
              </label>
              {invalidEnd ? (
                <p role="alert">End on or after the first occurrence.</p>
              ) : (
                !shown.repeat.until && <p className="text-muted">Leave the end date blank to repeat indefinitely.</p>
              )}
            </div>
          )}
          <p className="mt-1.5 text-[12px] text-muted">
            {first && shown.repeat ? `First due ${shortDate(first)}. Complete it to get the next task.` : "Choose a repeat schedule or leave it at Never."}
          </p>
        </div>
        <div>
          <p className="mb-1.5 text-[13px] font-semibold">
            Reminder <span className="kbd">B</span>
          </p>
          <div ref={remindRef} role="group" aria-label="Reminder" className={seg}>
            {REMINDS.map((r) => (
              <button
                key={r.label}
                type="button"
                aria-pressed={shown.remind === r.value}
                onClick={() => ((remindPicked.current = true), set({ remind: r.value, due: shown.due ?? (r.value === null ? null : today) }))}
              >
                {r.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 font-mono text-[12px] text-muted">
            {shown.due ? (shown.remind === null ? "No reminder." : remindLabel(shown.remind, shown.time) + ".") : "Pick a date to be reminded."}
          </p>
          {shown.due && shown.remind !== null && <NotifyPrompt />}
        </div>
      </div>
    </>
  );

  const footer = (
    <div className="sticky bottom-0 flex items-center gap-3 max-md:flex-wrap max-md:[&>span]:basis-full max-md:justify-end border-t border-hair bg-paper px-[18px] py-3">
      <span className="min-w-0 flex-1 font-mono text-[12px] text-muted">{summary}</span>
      <button type="button" className="nbtn" onClick={onClose}>
        Cancel
      </button>
      <button type="button" className="nbtn solid" disabled={invalid} onClick={submit}>
        Set{" "}
        <span aria-hidden className="kbd">
          Enter
        </span>
      </button>
    </div>
  );

  return (
    <TaskDialog label="Due date, repeat and reminder" width="max-w-[680px]" onKeyDown={onKey} onClose={onClose}>
      {body}
      {footer}
    </TaskDialog>
  );
}
