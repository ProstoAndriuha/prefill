import { useEffect, useMemo, useRef, useState } from "react";
import { TaskDialog } from "./TaskDialog";
import { addDays, parseDay, dayKey, shortDate, startOfWeek, timeLabel, weekdayLetters } from "./dates";
import { Back, Chevron } from "./pixels";
import type { Repeat } from "./types";
import { firstDue, parseTime, parseWhen, remindLabel, repeatLabel } from "./when";
import { enablePush, pushState, type PushState } from "./push";

/** Under the reminder choice: what this device needs before a reminder can reach it. */
function NotifyPrompt() {
  const [state, setState] = useState<PushState | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    pushState().then(setState, () => setState("unsupported"));
  }, []);
  if (state === null || state === "on") return null;
  const text: Record<Exclude<PushState, "on" | "off">, string> = {
    install: "On iPhone and iPad, add prefill tasks to your Home Screen to get reminders there.",
    unsupported: "This browser can't show reminders. They still reach your other devices.",
    denied: "Notifications are blocked for this site in this browser's settings.",
  };
  if (state !== "off") return <p className="mt-1.5 text-[12.5px] text-muted">{text[state]}</p>;
  return (
    <div className="mt-2">
      <button
        type="button"
        className="nbtn h-8 text-[13px]"
        onClick={() =>
          enablePush().then(setState, (e: unknown) =>
            setError(
              e instanceof Error && e.message === "push_off"
                ? "Reminders aren't switched on for this server yet."
                : "Couldn't turn on notifications. Try again.",
            ),
          )
        }
      >
        Turn on notifications here
      </button>
      {error && <p className="mt-1 text-[12.5px] text-muted">{error}</p>}
    </div>
  );
}

export type Schedule = { due: string | null; time: string | null; repeat: Repeat | null; remind: number | null };
export type PickerFocus = "date" | "repeat" | "remind";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const REPEATS: { label: string; value: Repeat | null }[] = [
  { label: "Never", value: null },
  { label: "Daily", value: { every: 1, unit: "day" } },
  { label: "Weekdays", value: { every: 1, unit: "day", weekdays: true } },
  { label: "Weekly", value: { every: 1, unit: "week" } },
  { label: "Monthly", value: { every: 1, unit: "month" } },
  { label: "Yearly", value: { every: 1, unit: "year" } },
];
const REMINDS: { label: string; value: number | null }[] = [
  { label: "None", value: null },
  { label: "At time", value: 0 },
  { label: "30 min", value: 30 },
  { label: "1 day", value: 1440 },
];
const sameRepeat = (a: Repeat | null, b: Repeat | null) =>
  a === null || b === null ? a === b : !b.days && !b.until && a.every === b.every && a.unit === b.unit && !!a.weekdays === !!b.weekdays;

/** Due date, time, repeat and reminder (D, R, B). Type a date like "fri 6pm", or pick one. */
export function DatePicker({
  title,
  today,
  initial,
  focus = "date",
  remindDefault = null,
  onSet,
  onClose,
}: {
  title: string;
  today: string;
  initial: Schedule;
  focus?: PickerFocus;
  /** From settings: a task that gets its first time also gets this reminder, unless one was picked. */
  remindDefault?: number | null;
  onSet: (s: Schedule) => void;
  onClose: () => void;
}) {
  const remindPicked = useRef(false);
  const [s, setS] = useState<Schedule>({ ...initial, due: initial.due ?? (focus === "date" ? null : today) });
  const [typed, setTyped] = useState("");
  const [timeText, setTimeText] = useState(initial.time ? timeLabel(initial.time) : "");
  const [month, setMonth] = useState(() => (initial.due ?? today).slice(0, 7));
  const [custom, setCustom] = useState(() => !!initial.repeat && !REPEATS.some((r) => sameRepeat(r.value, initial.repeat)));
  const input = useRef<HTMLInputElement>(null);
  const repeatRef = useRef<HTMLDivElement>(null);
  const remindRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focus === "repeat") repeatRef.current?.querySelector<HTMLButtonElement>("[aria-pressed=true]")?.focus();
    else if (focus === "remind") remindRef.current?.querySelector<HTMLButtonElement>("[aria-pressed=true]")?.focus();
    else input.current?.focus();
    if (focus !== "date") (focus === "repeat" ? repeatRef : remindRef).current?.scrollIntoView({ block: "center" });
  }, [focus]);

  const parsed = typed.trim() ? parseWhen(typed, today) : null;
  const shown: Schedule = parsed
    ? { ...s, due: parsed.due, time: parsed.time ?? s.time, repeat: s.repeat && parsed.due !== s.due ? { ...s.repeat, monthDay: undefined } : s.repeat }
    : s;

  const set = (patch: Partial<Schedule>) => setS((v) => ({ ...v, ...patch }));
  const pickDay = (due: string | null) => {
    set({ due, ...(due === null ? { repeat: null, remind: null } : { repeat: s.repeat ? { ...s.repeat, monthDay: undefined } : null }) });
    if (!due) {
      setCustom(false);
      setTimeText("");
    }
    setTyped("");
    if (due) setMonth(due.slice(0, 7));
  };
  const first = shown.repeat && shown.due ? firstDue(shown.due, shown.repeat) : shown.due;
  const invalidEnd = !!(first && shown.repeat?.until && shown.repeat.until < first);
  const invalidTime = !parsed?.time && !!timeText.trim() && !parseTime(timeText);
  const invalid = invalidEnd || (!!typed.trim() && !parsed) || invalidTime;
  function changeRepeat(repeat: Repeat | null) {
    set({ repeat, due: shown.due ?? (repeat ? today : null) });
  }
  const submit = () => {
    if (invalid) return;
    const t = timeText.trim() ? parseTime(timeText) : null;
    const out: Schedule = { ...shown, time: parsed?.time ?? (timeText.trim() ? (t ?? shown.time) : null) };
    out.due = first;
    if (first && out.repeat && ["month", "year"].includes(out.repeat.unit)) {
      out.repeat = { ...out.repeat, monthDay: out.repeat.monthDay ?? parseDay(first).getDate() };
    }
    if (!out.due) Object.assign(out, { time: null, repeat: null, remind: null });
    else if (!remindPicked.current && initial.time === null && out.time !== null && out.remind === null && remindDefault !== null) out.remind = remindDefault;
    onSet(out);
  };

  const weeks = useMemo(() => {
    const first = `${month}-01`;
    const start = startOfWeek(first);
    const days: string[] = [];
    for (let i = 0; i < 42; i++) days.push(addDays(start, i));
    return days;
  }, [month]);
  const shiftMonth = (n: number) => {
    const d = parseDay(`${month}-01`);
    setMonth(dayKey(new Date(d.getFullYear(), d.getMonth() + n, 1)).slice(0, 7));
  };

  const nextMonday = addDays(startOfWeek(today), 7);
  const picks: [string, string | null][] = [
    ["Today", today],
    ["Tomorrow", addDays(today, 1)],
    ["Next week", nextMonday],
    ["No date", null],
  ];

  const summary = first
    ? `Due ${shortDate(first)}${shown.time ? `, ${timeLabel(shown.time)}` : ""}${shown.repeat ? ` · ${repeatLabel(shown.repeat, first).toLowerCase()}` : ""}`
    : "No date";

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onClose());
    else if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") (e.preventDefault(), submit());
  };

  const seg =
    "grid grid-cols-4 gap-1 [&>button]:h-9 [&>button]:border [&>button]:border-hair [&>button]:text-[12px] [&>button:hover]:border-ink [&>button[aria-pressed=true]]:bg-ink [&>button[aria-pressed=true]]:text-paper max-md:[&>button]:h-11";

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
