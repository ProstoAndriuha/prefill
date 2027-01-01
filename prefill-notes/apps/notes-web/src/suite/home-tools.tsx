import { type ReactNode } from "react";

import { type HomeTaskRec as TaskRec } from "./home-tasks";

export type AppId = "notes" | "journal" | "tasks" | "drive" | "docs" | "sheets" | "books";

export type NoteRec = { id: string; version: number; data: { title?: string; body?: string; updated?: number; created?: number; icon?: string; starred?: boolean } };

export type JournalRec = { id: string; version: number; data: { day?: string; body?: string; updated?: number; journal?: string; starred?: boolean } };

export type WidgetId = "today" | "capture" | "continue" | "favorites";

export type Widgets = { journal: boolean; tasks: boolean; capture: boolean; layout: WidgetId[] };

export const WIDGET_KEY = "prefill-home-widgets";

export const LAYOUT_DEFAULT: WidgetId[] = ["today", "capture", "continue", "favorites"];

export const WIDGET_META: Record<WidgetId, { name: string; hint: string; fixed?: boolean }> = {
  today: { name: "Today's tasks", hint: "Due today and overdue" },
  capture: { name: "Quick capture", hint: "Notes and tasks" },
  continue: { name: "Continue working", hint: "Recent items from every app", fixed: true },
  favorites: { name: "Favorites", hint: "Starred across all six apps" },
};

export const loadWidgets = (): Widgets => {
  try {
    const v = JSON.parse(localStorage.getItem(WIDGET_KEY) ?? "null");
    const stored = Array.isArray(v?.layout) ? v.layout.filter((x: unknown): x is WidgetId => typeof x === "string" && x in WIDGET_META) : [];
    const layout = [...new Set([...stored, ...LAYOUT_DEFAULT])].filter((x): x is WidgetId => x in WIDGET_META);
    return { journal: v?.journal !== false, tasks: v?.tasks !== false, capture: v?.capture !== false, layout };
  } catch {
    return { journal: true, tasks: true, capture: true, layout: LAYOUT_DEFAULT };
  }
};

export const ACCENT: Record<AppId, string> = {
  notes: "#E6BE58",
  journal: "#E89570",
  tasks: "#69BE89",
  drive: "#72A8E8",
  docs: "#A48BEA",
  books: "#DE8C9F",
  sheets: "#4DC5B1",
};

export function noteText(body?: string): string {
  const t = (body ?? "").trim();
  if (!t) return "";
  if (t.startsWith("{") || t.startsWith("[")) return "";
  return t.replace(/::[a-z]+\[[^\]]*\]/gi, " ").replace(/\s+/g, " ").trim();
}

export function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const dayTitle = (day: string) => new Date(day + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

export function tasksToday(tasks: TaskRec[], today: string) {
  let total = 0;
  let finished = 0;
  for (const t of tasks) {
    const d = t.data;
    const done = typeof d.done === "number";
    const doneToday = done && todayKey(new Date(d.done as number)) === today;
    const due = d.due ?? null;
    const forToday = due === today || (doneToday && (due === null || due <= today));
    if (forToday) {
      total++;
      if (done) finished++;
    }
  }
  return { total, finished };
}

export type Card = {
    key: string;
    kind: string;
    appId: AppId;
    app: string;
    title: string;
    preview: ReactNode;
    when: number;
    open: () => void;
    /** A temporary reveal/hide control for journal cards. */
    reveal?: { label: string; action: () => void };
    concealed?: boolean;
  };

export type Fav = { key: string; appId: AppId; app: string; title: string; open: () => void; concealed?: boolean };

export function LockGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      <path d="M3 1h6v1H3zM2 2h1v3H2zM9 2h1v3H9zM2 5h8v6H2zM5 7h2v2H5z" fill="currentColor" />
    </svg>
  );
}

export function Concealed({ children }: { children: ReactNode }) {
  return (
    <span className="home-concealed">
      <svg width="12" height="12" viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
        <path d="M3 1h6v1H3zM2 2h1v3H2zM9 2h1v3H9zM2 5h8v6H2zM5 7h2v2H5z" fill="currentColor" />
      </svg>
      {children}
    </span>
  );
}

export function DocLines({ text }: { text: string }) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 4);
  if (!lines.length) return <>Empty document</>;
  return (
    <span className="home-doc-lines" aria-hidden>
      <b>{lines[0].slice(0, 46)}</b>
      {lines.slice(1).map((l, i) => (
        <i key={i}>{l.slice(0, 56)}</i>
      ))}
    </span>
  );
}
