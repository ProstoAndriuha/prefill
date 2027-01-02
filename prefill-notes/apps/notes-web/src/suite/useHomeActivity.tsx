import { useMemo } from "react";

import { handOffTo } from "../cross";

import { docText, excerpt, kindOf } from "./bits";

import { AppId, noteText, dayTitle, tasksToday, Fav } from "./home-tools";
import type { HomeProps } from "./useHomePreferences";
import type { useHomePreferences } from "./useHomePreferences";
import type { useHomeLibrary } from "./useHomeLibrary";

export function useHomeActivity(previous: HomeProps & ReturnType<typeof useHomePreferences> & ReturnType<typeof useHomeLibrary>) {
  const {
    onOpenItem,
    search,
    notes,
    journals,
    tasks,
    today,
    privateMode,
    journalTextVisible,
    docs,
    sheets,
    files,
    cards,
  } = previous;
  const top = cards.sort((a, b) => b.when - a.when).slice(0, 4);

  // Favorites: starred notes, journal entries, documents, spreadsheets and files.

  const favorites: Fav[] = [
    ...notes.filter((n) => n.data.starred).map((n) => ({ key: "n:" + n.id, appId: "notes" as const, app: "Notes", title: n.data.title || "Untitled", open: () => void handOffTo("notes", `/notes/#${n.id}`), concealed: privateMode })),
    ...journals.filter((j) => j.data.starred).map((j) => ({ key: "j:" + j.id, appId: "journal" as const, app: "Journal", title: dayTitle(j.data.day ?? ""), open: () => void handOffTo("journal", `/journal/#${j.id}`), concealed: true })),
    ...docs.filter((i) => i.data.star).map((i) => ({ key: "d:" + i.id, appId: "docs" as const, app: "Docs", title: i.data.name, open: () => onOpenItem(i) })),
    ...sheets.filter((i) => i.data.star).map((i) => ({ key: "s:" + i.id, appId: "sheets" as const, app: "Sheets", title: i.data.name, open: () => onOpenItem(i) })),
    ...files.filter((i) => i.data.star).map((i) => ({ key: "f:" + i.id, appId: "drive" as const, app: "Drive", title: i.data.name, open: () => onOpenItem(i) })),
  ].slice(0, 8);

  // Today's tasks: the list mirrors the Tasks app, and the meter uses the same calculation.
  const openTasks = tasks.filter((t) => typeof t.data.done !== "number");
  const todayTasks = openTasks
    .filter((t) => t.data.due !== null && t.data.due !== undefined && t.data.due <= today)
    .sort((a, b) => {
      const ad = a.data.due ?? "";
      const bd = b.data.due ?? "";
      if (ad !== bd) return ad < bd ? -1 : 1;
      if (a.data.time && b.data.time && a.data.time !== b.data.time) return a.data.time < b.data.time ? -1 : 1;
      if (a.data.time && !b.data.time) return -1;
      if (!a.data.time && b.data.time) return 1;
      return (b.data.priority ?? 0) - (a.data.priority ?? 0);
    });
  const progress = tasksToday(tasks, today);
  const meterCells = Math.min(10, Math.max(progress.total, 0));
  const meterOn = Math.round((progress.finished / Math.max(1, progress.total)) * meterCells);

  const query = search.trim().toLowerCase();
  const hits = useMemo(() => {
    if (!query) return [];
    type Hit = { key: string; appId: AppId; app: string; title: string; sub: string; open: () => void };
    const out: Hit[] = [];
    const has = (...parts: (string | undefined)[]) => parts.some((p) => (p ?? "").toLowerCase().includes(query));
    for (const n of notes) if (has(n.data.title, privateMode ? "" : noteText(n.data.body))) out.push({ key: "sn:" + n.id, appId: "notes", app: "Notes", title: n.data.title || "Untitled", sub: privateMode ? "Note" : excerpt(noteText(n.data.body), 90) || "Empty page", open: () => void handOffTo("notes", `/notes/#${n.id}`) });
    for (const j of journals) {
      const title = dayTitle(j.data.day ?? "");
      if (has(title) || (journalTextVisible && has(j.data.body))) out.push({ key: "sj:" + j.id, appId: "journal", app: "Journal", title, sub: journalTextVisible ? excerpt(j.data.body ?? "", 90) : "Journal entry", open: () => void handOffTo("journal", `/journal/#${j.id}`) });
    }
    for (const d of docs) if (has(d.data.name, privateMode ? "" : docText(d.data))) out.push({ key: "sd:" + d.id, appId: "docs", app: "Docs", title: d.data.name, sub: privateMode ? "Document" : excerpt(docText(d.data), 90) || "Document", open: () => onOpenItem(d) });
    for (const s of sheets) if (has(s.data.name)) out.push({ key: "ss:" + s.id, appId: "sheets", app: "Sheets", title: s.data.name, sub: "Spreadsheet", open: () => onOpenItem(s) });
    for (const f of files) if (has(f.data.name)) out.push({ key: "sf:" + f.id, appId: "drive", app: "Drive", title: f.data.name, sub: kindOf(f) === "image" ? "Image" : "File", open: () => onOpenItem(f) });
    for (const t of tasks) if (has(t.data.title)) out.push({ key: "st:" + t.id, appId: "tasks", app: "Tasks", title: t.data.title || "Untitled", sub: typeof t.data.done === "number" ? "Done" : t.data.due ? `Due ${t.data.due}` : "Task", open: () => void handOffTo("tasks", `/tasks/#${t.id}`) });
    return out.slice(0, 14);
  }, [query, notes, journals, docs, sheets, files, tasks, privateMode, journalTextVisible]);

  return {
    top,
    favorites,
    todayTasks,
    progress,
    meterCells,
    meterOn,
    query,
    hits,
  };
}
