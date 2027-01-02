import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, parseDay, dayKey, shortDate, startOfWeek, timeLabel } from "./dates";
import type { Repeat } from "./types";
import { firstDue, parseTime, parseWhen, repeatLabel } from "./when";

export type Schedule = { due: string | null; time: string | null; repeat: Repeat | null; remind: number | null };
export type PickerFocus = "date" | "repeat" | "remind";

import { REPEATS, sameRepeat } from "./datePickerOptions";

export function useDatePickerState({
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


  return { title, today, onClose, remindPicked, typed, setTyped, timeText, setTimeText, month, custom, setCustom, input, repeatRef, remindRef, parsed, shown, set, pickDay, first, invalidEnd, invalidTime, invalid, changeRepeat, submit, weeks, shiftMonth, picks, summary, onKey, seg };
}
