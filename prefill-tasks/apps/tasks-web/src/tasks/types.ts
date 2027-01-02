/** What lives inside each encrypted record. The server sees none of it. */

export type Priority = 0 | 1 | 2 | 3;

export type Subtask = { id: string; title: string; done: boolean };

/** Every `every` days, weeks, months or years; `weekdays` skips Saturday and Sunday. */
export type Repeat = {
  every: number;
  unit: "day" | "week" | "month" | "year";
  weekdays?: boolean;
  /** Sunday = 0. Weekly intervals use Monday as the first day. */
  days?: number[];
  monthDay?: number;
  until?: string;
};

export type Task = {
  type: "task";
  title: string;
  notes: string;
  /** The list's record id, or "" for the Inbox. */
  list: string;
  /** A local calendar day, "2026-12-11", or null for no date. */
  due: string | null;
  /** "18:00" on the due day, or null. */
  time: string | null;
  priority: Priority;
  /** Finishing it makes the next one, this far from its due day. */
  repeat: Repeat | null;
  /** Advances only on completion, so Undo can start a fresh occurrence after deletion. */
  repeatGeneration?: number;
  /** Minutes before the due time to remind; 0 is at the time. Null for none. */
  remind: number | null;
  tags: string[];
  subtasks: Subtask[];
  /** How long it should take, in minutes, or null. Board columns and the calendar add these up. */
  estimate: number | null;
  /** The section of its list it sits in (a board column), or null for the first. */
  section: string | null;
  /** Files attached to it. Their bytes are encrypted here and kept in object storage under each id. */
  files: Attachment[];
  /** Remind on arriving at or leaving a place. Only the phone app watches location; it never reaches the server. */
  place: PlaceReminder | null;
  /** When it was completed (ms), or null while open. */
  done: number | null;
  /** Manual order within its list; smaller comes first. */
  order: number;
  created: number;
  updated: number;
};

export type List = {
  type: "list";
  name: string;
  /** Which of the pixel swatches marks it in the sidebar. */
  pattern: number;
  order: number;
  created: number;
  /** The list's sections, in order: headings in the list, columns on the board. */
  sections: Section[];
  /** How the list opens. */
  layout: "list" | "board";
};

export type Section = { id: string; name: string };

export type Attachment = { id: string; name: string; mime: string; size: number; added: number };
/** A place saved by name. The coordinates stay inside the encrypted record. */
export type Place = { id: string; name: string; lat: number; lng: number };
export type PlaceReminder = { place: Place; when: "arrive" | "leave"; radius: 100 | 250 | 500; once: boolean };

/** How long finished tasks stay visible in lists and boards before only the Logbook has them. */
export type ShowDone = "day" | "week" | "always" | "hidden";

/** Settings that follow the account to every device. One record of them, encrypted like the rest. */
export type Prefs = {
  type: "prefs";
  /** Where new tasks go when you're not in a list: "" for the Inbox, or a list's id. */
  defaultList: string;
  /** 1 for Monday, 0 for Sunday. */
  weekStart: 0 | 1;
  clock: "auto" | "12" | "24";
  /** Finished tasks stay visible in their list/board for this long before only the Logbook has them. */
  showCompleted: ShowDone;
  showTags: boolean;
  /** For new tasks given a time: minutes before to remind, or null for none. */
  remindDefault: number | null;
  /** When a dated task with no time is reminded, or null for not at all. */
  dateOnlyTime: string | null;
  quiet: { on: boolean; from: string; to: string };
  /** Snooze buttons on a reminder, in minutes; 1440 means tomorrow morning. */
  snooze: number[];
  /** Quick add reads dates, repeats, estimates, lists and priority out of the sentence. */
  sentence: boolean;
  /** Places to pick for place reminders: home, work, and any others. */
  places: Place[];
  /** How many hours a normal working day holds, for the workload warning. */
  dayHours: number;
  /** Plan my day: working window, lunch break and short breaks between tasks. */
  workStart: string;
  workEnd: string;
  lunch: string | null;
  lunchMin: number;
  breakMin: number;
};

export const DEFAULT_PREFS: Prefs = {
  type: "prefs",
  defaultList: "",
  weekStart: 1,
  clock: "auto",
  showCompleted: "day",
  showTags: true,
  remindDefault: null,
  dateOnlyTime: "09:00",
  quiet: { on: false, from: "23:00", to: "07:00" },
  snooze: [60, 1440],
  sentence: true,
  places: [],
  dayHours: 8,
  workStart: "09:00",
  workEnd: "17:30",
  lunch: "12:30",
  lunchMin: 30,
  breakMin: 10,
};

export type Content = Task | List | Prefs;

export type Entry<T extends Content = Content> = { id: string; version: number; data: T };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Fill in anything an older or newer version of the app left out, so views never meet undefined. */
export function normalize(v: unknown): Content | null {
  if (!isObject(v)) return null;
  if (v.type === "list" && typeof v.name === "string") {
    return {
      type: "list",
      name: v.name,
      pattern: typeof v.pattern === "number" ? v.pattern : 0,
      order: typeof v.order === "number" ? v.order : 0,
      created: typeof v.created === "number" ? v.created : 0,
      sections: [],
      layout: "list",
      ...v,
    } as List;
  }
  if (v.type === "prefs") {
    const q = isObject(v.quiet) ? v.quiet : {};
    const { logbookAfter, ...rest } = v as Record<string, unknown>;
    const old = logbookAfter === "now" ? "hidden" : logbookAfter === "day" ? "day" : undefined;
    const valid = (x: unknown): x is ShowDone => x === "day" || x === "week" || x === "always" || x === "hidden";
    const showCompleted = valid(v.showCompleted) ? v.showCompleted : (old ?? DEFAULT_PREFS.showCompleted);
    return { ...DEFAULT_PREFS, ...rest, showCompleted, quiet: { ...DEFAULT_PREFS.quiet, ...q } } as Prefs;
  }
  if (v.type === "task" && typeof v.title === "string") {
    const p = v.priority;
    return {
      notes: "",
      list: "",
      due: null,
      time: null,
      repeat: null,
      remind: null,
      tags: [],
      subtasks: [],
      estimate: null,
      section: null,
      files: [],
      place: null,
      done: null,
      order: 0,
      created: 0,
      updated: 0,
      ...v,
      priority: p === 1 || p === 2 || p === 3 ? p : 0,
      // Links to Notes pages were taken out; old ones are dropped when the task is next saved.
      links: undefined,
    } as unknown as Task;
  }
  return null;
}

export const isTask = (e: Entry): e is Entry<Task> => e.data.type === "task";
export const isList = (e: Entry): e is Entry<List> => e.data.type === "list";

export function newTask(fields: Partial<Task> & { title: string }): Task {
  const now = Date.now();
  return { type: "task", notes: "", list: "", due: null, time: null, priority: 0, repeat: null, remind: null, tags: [], subtasks: [], estimate: null, section: null, files: [], place: null, done: null, order: now, created: now, updated: now, ...fields };
}

/** The sidebar's swatches, in the order new lists take them. */
export const PATTERNS = [
  "conic-gradient(var(--color-ink) 25%,transparent 0 50%,var(--color-ink) 0 75%,transparent 0) 0 0/4px 4px",
  "radial-gradient(var(--color-ink) 1px,transparent 1.3px) 0 0/4px 4px",
  "repeating-linear-gradient(45deg,var(--color-ink) 0 1.5px,transparent 1.5px 4px)",
  "repeating-linear-gradient(0deg,var(--color-ink) 0 1.5px,transparent 1.5px 4px)",
  "conic-gradient(var(--color-ink) 25%,transparent 0 50%,var(--color-ink) 0 75%,transparent 0) 0 0/8px 8px",
  "radial-gradient(var(--color-ink) .7px,transparent .9px) 0 0/3px 3px",
  "linear-gradient(var(--color-ink) 1px,transparent 1px) 0 0/4px 4px,linear-gradient(90deg,var(--color-ink) 1px,transparent 1px) 0 0/4px 4px",
];
