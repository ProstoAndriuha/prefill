import { destinationError } from "../journal/entries";
import { useMemo, useState } from "react";
import { currentRun, dayToDate, localDay, wordCount } from "../journal/look";
import type { Journals } from "../journal/store";
import type { Entry, FileRec, Page } from "../journal/types";
import { moodOf, photoPrints } from "./MoodBits";
import { seriesOf, seriesList } from "./calendarSeries";
export { seriesOf, seriesList, type MoodLookup } from "./calendarSeries";

export function useCalendarController({
  store,
  today,
  focus,
  initialJournal,
  onOpen,
}: {
  initialJournal?: string;
  store: Journals;
  today: Date;
  focus?: string;
  onOpen: (journal: string, day: string) => void;
}) {
  const todayKey = localDay(today);
  const weekStart = store.settings.weekStart;
  const customMoods = store.settings.customMoods ?? [];
  const files = store.files as Map<string, Entry<FileRec>>;
  const [filter, setFilter] = useState<string>(() => {
    const j = store.journals.find((j) => j.id === initialJournal);
    return j ? seriesOf(j) : "all";
  });
  const [target, setTarget] = useState(initialJournal);
  const [mode, setMode] = useState<"month" | "year">("month");
  const [selected, setSelected] = useState(focus ?? todayKey);
  const [month, setMonth] = useState(() => {
    const d = dayToDate(focus ?? todayKey);
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const journalById = useMemo(() => new Map(store.journals.map((j) => [j.id, j])), [store.journals]);
  const chips = seriesList(store.journals);
  const pages = useMemo(
    () =>
      store.pages.filter((p) => {
        const j = journalById.get(p.data.journal);
        return j && (filter === "all" || seriesOf(j) === filter);
      }),
    [store.pages, journalById, filter],
  );
  const byDay = useMemo(() => {
    const m = new Map<string, Entry<Page>[]>();
    for (const p of pages) m.set(p.data.day, [...(m.get(p.data.day) ?? []), p]);
    return m;
  }, [pages]);

  const pick = (day: string) => {
    setSelected(day);
    const d = dayToDate(day);
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  };
  const shift = (n: number) =>
    mode === "month" ? setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1)) : setMonth(new Date(month.getFullYear() + n, month.getMonth(), 1));

  const eligible = store.journals.filter((j) => (filter === "all" || seriesOf(j) === filter) && !destinationError(j, selected, todayKey, store.pages));
  const destination = eligible.find((j) => j.id === target) ?? eligible[0];
  const monthKey = localDay(month).slice(0, 7);
  const inMonth = pages.filter((p) => p.data.day.startsWith(monthKey));
  const stats = {
    days: new Set(inMonth.map((p) => p.data.day)).size,
    words: inMonth.reduce((n, p) => n + wordCount(p.data.body), 0),
    run: currentRun(byDay.keys(), today),
    photos: inMonth.reduce((n, p) => n + photoPrints(p.data.prints, files).length, 0),
  };
  const favorites = inMonth
    .filter((p) => p.data.starred)
    .sort((a, b) => (a.data.day < b.data.day ? 1 : -1))
    .slice(0, 4);
  const monthPhotos = inMonth
    .slice()
    .sort((a, b) => (a.data.day < b.data.day ? 1 : -1))
    .flatMap((p) =>
      photoPrints(p.data.prints, files)
        .map((pr, i) => ({ pr, rec: files.get(pr.file)?.data, day: p.data.day, key: p.id + ":" + i, journal: p.data.journal })),
    );
  const moodCounts = (() => {
    const counts = new Map<string, { info: { id: string; label: string; color: string }; n: number }>();
    for (const p of inMonth) {
      const m = moodOf(p.data.mood, customMoods);
      if (!m) continue;
      const cur = counts.get(m.id);
      counts.set(m.id, { info: m, n: (cur?.n ?? 0) + 1 });
    }
    return [...counts.values()].sort((a, b) => b.n - a.n);
  })();
  const topMoodCount = Math.max(1, ...moodCounts.map((m) => m.n));
  // Words per day this month, for the little activity pattern.
  const wordsByDay = new Map<string, number>();
  for (const p of inMonth) wordsByDay.set(p.data.day, (wordsByDay.get(p.data.day) ?? 0) + wordCount(p.data.body));
  const yearKey = String(month.getFullYear());
  const yearDays = [...byDay.keys()].filter((d) => d.startsWith(yearKey));
  const nameOf = (p: Entry<Page>) => {
    const j = journalById.get(p.data.journal)?.data;
    return j ? `${j.name || "Untitled"}${j.volume > 1 ? ` ${j.volume}` : ""}` : "";
  };

  return {
    __model: true as const,
    todayKey,
    filter,
    setFilter,
    mode,
    setMode,
    month,
    chips,
    pick,
    shift,
    yearKey,
    onOpen,
    weekStart,
    customMoods,
    files,
    setTarget,
    selected,
    byDay,
    eligible,
    destination,
    yearDays,
    nameOf,
    monthKey,
    inMonth,
    stats,
    favorites,
    monthPhotos,
    moodCounts,
    topMoodCount,
    wordsByDay,
  };
}

export type CalendarModel = Extract<ReturnType<typeof useCalendarController>, { __model: true }>;
