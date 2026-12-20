import { addDays, dayKey, sameDay, startOfWeek } from "./dates.ts";
import type { Entry, List, Section, ShowDone, Subtask, Task } from "./types.ts";

export type View =
  | { kind: "today" }
  | { kind: "inbox" }
  | { kind: "upcoming" }
  | { kind: "logbook" }
  | { kind: "calendar" }
  | { kind: "list"; id: string }
  | { kind: "tag"; name: string }
  | { kind: "lists" };

export function viewPath(v: View): string {
  switch (v.kind) {
    case "list":
      return `/lists/${v.id}`;
    case "tag":
      return `/tags/${encodeURIComponent(v.name)}`;
    default:
      return `/${v.kind}`;
  }
}

export function viewFromPath(path: string): View {
  const [, a, b] = path.split("/");
  if (a === "lists" && b) return { kind: "list", id: b };
  if (a === "lists") return { kind: "lists" };
  if (a === "tags" && b) return { kind: "tag", name: decodeURIComponent(b) };
  if (a === "inbox" || a === "upcoming" || a === "logbook" || a === "calendar") return { kind: a };
  return { kind: "today" };
}

export const sameView = (a: View, b: View) => viewPath(a) === viewPath(b);

/** Manual order, then oldest first. */
export const byOrder = (a: Entry<Task>, b: Entry<Task>) => a.data.order - b.data.order || a.data.created - b.data.created;

/** Rows stay in place while their completion can still be undone. */
const shown = (t: Entry<Task>, recent: ReadonlySet<string>) => t.data.done === null || recent.has(t.id);

/** Whether a finished task is still shown in place on `day` for the chosen setting. */
export function doneInWindow(done: number, day: string, show: ShowDone): boolean {
  if (show === "hidden") return false;
  if (show === "always") return true;
  const key = dayKey(new Date(done));
  if (show === "day") return key === day;
  return key >= startOfWeek(day) && key <= day;
}

/** A row is visible in a list or board when open, just finished (Undo window), or within the completed window. */
const inPlace = (t: Entry<Task>, recent: ReadonlySet<string>, day?: string, show: ShowDone = "hidden") =>
  t.data.done === null || recent.has(t.id) || (!!day && doneInWindow(t.data.done, day, show));

export type TodayView = {
  overdue: Entry<Task>[];
  /** The overdue tasks eligible for rescheduling, regardless of completion visibility. */
  openOverdue: Entry<Task>[];
  due: Entry<Task>[];
  /** Finished today and no longer shown in place. */
  doneEarlier: Entry<Task>[];
  /** The day meter: how many of today's tasks there are, and how many are done. */
  total: number;
  finished: number;
};

export function today(tasks: Entry<Task>[], day: string, recent: ReadonlySet<string> = new Set(), show: ShowDone = "hidden"): TodayView {
  const overdue: Entry<Task>[] = [];
  const due: Entry<Task>[] = [];
  const doneEarlier: Entry<Task>[] = [];
  let total = 0;
  let finished = 0;
  for (const t of tasks) {
    const d = t.data;
    const doneToday = d.done !== null && sameDay(d.done, day);
    const forToday = d.due === day || (doneToday && (d.due === null || d.due <= day));
    if (forToday) {
      total++;
      if (d.done !== null) finished++;
    }
    const place = inPlace(t, recent, day, show);
    if (d.due !== null && d.due < day && (d.done === null || place)) overdue.push(t);
    else if (d.due === day && place) due.push(t);
    else if (doneToday && !place) doneEarlier.push(t);
  }
  overdue.sort((a, b) => (a.data.due! < b.data.due! ? -1 : a.data.due! > b.data.due! ? 1 : byOrder(a, b)));
  due.sort(byTimeThenOrder);
  doneEarlier.sort((a, b) => b.data.done! - a.data.done!);
  const openOverdue = overdue.filter((t) => t.data.done === null);
  return { overdue, openOverdue, due, doneEarlier, total, finished };
}

/** Tasks with a time come first, earliest first; the rest keep their manual order. */
export function byTimeThenOrder(a: Entry<Task>, b: Entry<Task>): number {
  const ta = a.data.time;
  const tb = b.data.time;
  if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
  if (ta && !tb) return -1;
  if (!ta && tb) return 1;
  return byOrder(a, b);
}

export type ListView = { open: Entry<Task>[]; done: Entry<Task>[] };

/** A list's tasks: the ones shown in place in manual order, and the finished ones kept to the side. */
export function inList(tasks: Entry<Task>[], list: string, recent: ReadonlySet<string> = new Set(), day?: string, show: ShowDone = "hidden"): ListView {
  return split(tasks.filter((t) => t.data.list === list), recent, day, show);
}

/** Tasks with every one of these tags. */
export function withTag(tasks: Entry<Task>[], tag: string | string[], recent: ReadonlySet<string> = new Set(), day?: string, show: ShowDone = "hidden"): ListView {
  const tags = typeof tag === "string" ? [tag] : tag;
  return split(tasks.filter((t) => tags.every((g) => t.data.tags.includes(g))), recent, day, show);
}

/** Open tasks grouped by list, in the lists' order with the Inbox first. */
export function byList(tasks: Entry<Task>[], listOrder: string[]): { list: string; tasks: Entry<Task>[] }[] {
  const groups = new Map<string, Entry<Task>[]>();
  for (const t of tasks) groups.set(t.data.list, [...(groups.get(t.data.list) ?? []), t]);
  const rank = (id: string) => (id === "" ? -1 : listOrder.indexOf(id) < 0 ? listOrder.length : listOrder.indexOf(id));
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([list, tasks]) => ({ list, tasks }));
}

/** The tag changes that renaming `from` to `to` makes (merging when `to` is already on a task). Empty `to` removes it. */
export function retag(tasks: Entry<Task>[], from: string, to: string): [string, string[]][] {
  const out: [string, string[]][] = [];
  for (const t of tasks) {
    if (!t.data.tags.includes(from)) continue;
    const next: string[] = [];
    for (const g of t.data.tags) {
      const n = g === from ? to : g;
      if (n && !next.includes(n)) next.push(n);
    }
    out.push([t.id, next]);
  }
  return out;
}

function split(tasks: Entry<Task>[], recent: ReadonlySet<string>, day?: string, show: ShowDone = "hidden"): ListView {
  const open = tasks.filter((t) => inPlace(t, recent, day, show)).sort(byOrder);
  const kept = new Set(open.map((t) => t.id));
  const done = tasks.filter((t) => !kept.has(t.id)).sort((a, b) => b.data.done! - a.data.done!);
  return { open, done };
}

export type Counts = { inbox: number; today: number; lists: Map<string, number>; tags: Map<string, number> };

/** Open tasks per place, for the sidebar. Today counts overdue too: they all need doing today. */
export function counts(tasks: Entry<Task>[], day: string): Counts {
  const c: Counts = { inbox: 0, today: 0, lists: new Map(), tags: new Map() };
  for (const { data: d } of tasks) {
    if (d.done !== null) continue;
    if (d.list === "") c.inbox++;
    else c.lists.set(d.list, (c.lists.get(d.list) ?? 0) + 1);
    if (d.due !== null && d.due <= day) c.today++;
    for (const tag of d.tags) c.tags.set(tag, (c.tags.get(tag) ?? 0) + 1);
  }
  return c;
}

/** Every tag in use, most used first, then by name. */
export function tagNames(c: Counts): string[] {
  return [...c.tags.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

export const sortLists = (lists: Entry<List>[]) => [...lists].sort((a, b) => a.data.order - b.data.order || a.data.created - b.data.created);

export type DayLoad = { day: string; count: number };
export type DayGroup = { day: string; tasks: Entry<Task>[] };
export type UpcomingView = { load: DayLoad[]; groups: DayGroup[]; total: number; busiest: string | null; later: number };

/** The next `span` days from tomorrow: how full each one is, and their open tasks by day. */
export function upcoming(tasks: Entry<Task>[], day: string, span = 14, recent: ReadonlySet<string> = new Set()): UpcomingView {
  const last = addDays(day, span);
  const byDay = new Map<string, Entry<Task>[]>();
  let later = 0;
  for (const t of tasks) {
    const d = t.data;
    if (d.due === null || d.due <= day || !shown(t, recent)) continue;
    if (d.due > last) {
      if (d.done === null) later++;
      continue;
    }
    byDay.set(d.due, [...(byDay.get(d.due) ?? []), t]);
  }
  const load: DayLoad[] = [];
  const groups: DayGroup[] = [];
  let busiest: DayLoad | null = null;
  let total = 0;
  for (let i = 1; i <= span; i++) {
    const key = addDays(day, i);
    const list = (byDay.get(key) ?? []).sort(byTimeThenOrder);
    const count = list.filter((t) => t.data.done === null).length;
    load.push({ day: key, count });
    total += count;
    if (count && (!busiest || count > busiest.count)) busiest = { day: key, count };
    if (list.length) groups.push({ day: key, tasks: list });
  }
  return { load, groups, total, busiest: busiest && busiest.count > 1 ? busiest.day : null, later };
}

export type LogbookView = { groups: DayGroup[]; year: Map<string, number>; doneThisYear: number; streak: number; thisWeek: number; more: boolean };

/** Finished tasks grouped by the day they were finished, newest first, with the year's tally. */
export function logbook(tasks: Entry<Task>[], day: string, list: string | null = null, days = 30): LogbookView {
  const year = new Map<string, number>();
  const thisYear = day.slice(0, 4);
  const monday = startOfWeek(day);
  let doneThisYear = 0;
  let thisWeek = 0;
  const byDay = new Map<string, Entry<Task>[]>();
  for (const t of tasks) {
    if (t.data.done === null) continue;
    const key = dayKey(new Date(t.data.done));
    year.set(key, (year.get(key) ?? 0) + 1);
    if (key.startsWith(thisYear)) doneThisYear++;
    if (key >= monday && key <= day) thisWeek++;
    if (list !== null && t.data.list !== list) continue;
    byDay.set(key, [...(byDay.get(key) ?? []), t]);
  }
  // Days in a row with something finished, counting back from today (or yesterday, if today is still empty).
  let streak = 0;
  let cursor = year.has(day) ? day : addDays(day, -1);
  while (year.has(cursor)) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  const keys = [...byDay.keys()].sort().reverse();
  const groups = keys.slice(0, days).map((k) => ({ day: k, tasks: byDay.get(k)!.sort((a, b) => b.data.done! - a.data.done!) }));
  return { groups, year, doneThisYear, streak, thisWeek, more: keys.length > days };
}

/** A task's section in its list: the one it names, or the first when it names none that exists. */
export function sectionOf(t: Task, sections: Section[]): string | null {
  if (!sections.length) return null;
  return t.section && sections.some((s) => s.id === t.section) ? t.section : sections[0].id;
}

/**
 * Fit a source list's sections onto the destination's when an import reuses it. An id the
 * destination already has is kept; otherwise a section is matched by name only when that name is
 * unambiguous on both sides. Anything else gets a new section of its own, so an imported task can
 * never be moved into the destination's first column by accident.
 */
export function adoptSections(source: Section[], destination: Section[], newId: () => string = () => crypto.randomUUID()): { sections: Section[]; map: Map<string, string> } {
  const key = (s: Section) => s.name.trim().toLowerCase();
  const byId = new Set(destination.map((s) => s.id));
  const destNames = new Map<string, number>();
  const sourceNames = new Map<string, number>();
  for (const s of destination) destNames.set(key(s), (destNames.get(key(s)) ?? 0) + 1);
  for (const s of source) sourceNames.set(key(s), (sourceNames.get(key(s)) ?? 0) + 1);
  const sections = [...destination];
  const map = new Map<string, string>();
  for (const s of source) {
    const name = key(s);
    const match = destination.find((d) => key(d) === name);
    if (byId.has(s.id)) {
      map.set(s.id, s.id);
    } else if (match && destNames.get(name) === 1 && sourceNames.get(name) === 1) {
      map.set(s.id, match.id);
    } else {
      const id = newId();
      sections.push({ id, name: s.name });
      map.set(s.id, id);
    }
  }
  return { sections, map };
}

/** Open tasks by section, in the sections' order. With no sections, one group holds them all. */
export function bySection(tasks: Entry<Task>[], sections: Section[]): { section: Section | null; tasks: Entry<Task>[] }[] {
  if (!sections.length) return [{ section: null, tasks }];
  return sections.map((s) => ({ section: s, tasks: tasks.filter((t) => sectionOf(t.data, sections) === s.id) }));
}

/** What's left to do, by the estimates: minutes, over the tasks that have one. */
export function minutesLeft(tasks: Entry<Task>[]): number {
  return tasks.reduce((n, t) => n + (t.data.done === null ? (t.data.estimate ?? 0) : 0), 0);
}

/** An `order` that puts a task between two neighbours (either may be missing). */
export function orderBetween(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return Date.now();
  if (before === undefined) return after! - 1024;
  if (after === undefined) return before + 1024;
  return (before + after) / 2;
}

/** Move a subtask one step up (-1) or down (+1) by id, keeping every item intact. */
export function moveSubtask(subs: Subtask[], id: string, delta: -1 | 1): Subtask[] {
  const from = subs.findIndex((s) => s.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= subs.length) return subs;
  const next = subs.slice();
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}
