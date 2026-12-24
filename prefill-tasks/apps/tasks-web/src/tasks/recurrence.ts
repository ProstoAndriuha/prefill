import { dayKey, parseDay } from "./dates.ts";
import { followingDue } from "./when.ts";
import { newTask, type Task } from "./types.ts";

export function nextOccurrence(t: Task, today = dayKey()): Task | null {
  if (!t.repeat || t.done != null) return null;
  const from = t.due ?? today;
  const due = followingDue(from, t.repeat);
  if (!due) return null;
  // Keep the original day across short months and non-leap years.
  const repeat = ["month", "year"].includes(t.repeat.unit) && !t.repeat.monthDay
    ? { ...t.repeat, monthDay: parseDay(from).getDate() }
    : t.repeat;
  return newTask({
    ...t,
    repeat,
    due,
    done: null,
    subtasks: (t.subtasks ?? []).map((s) => ({ ...s, done: false })),
  });
}
