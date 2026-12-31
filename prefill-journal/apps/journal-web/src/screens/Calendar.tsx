import { destinationError } from "../journal/entries";
import { useMemo, useState } from "react";
import { currentRun, dayToDate, firstLine, localDay, longestRun, MONTH_NAMES, monthGrid, monthTitle, pageDate, wordCount, yearDayA11y } from "../journal/look";
import type { Journals } from "../journal/store";
import type { Entry, FileRec, Journal, Page } from "../journal/types";
import { ToolButton } from "../ui";
import { moodOf, MoodSymbol, PhotoThumb, photoPrints } from "./MoodBits";

/** Every volume of a journal shares one series key: the id of Volume 1. */
export const seriesOf = (j: Entry<Journal>) => j.data.series ?? j.id;

/** The journals to filter by, one chip per series, named after its newest volume. */
export function seriesList(journals: Entry<Journal>[]): { key: string; name: string }[] {
  const by = new Map<string, Entry<Journal>>();
  for (const j of journals) {
    const k = seriesOf(j);
    const seen = by.get(k);
    if (!seen || j.data.volume > seen.data.volume) by.set(k, j);
  }
  return [...by.entries()].map(([key, j]) => ({ key, name: j.data.name || "Untitled" }));
}

/**
 * Browse by date, like a journal's contents page: a month grid where written days carry their
 * mood colour, a photo thumbnail or a drawing mark; the day's first lines underneath; a year of
 * squares; On this day; and a monthly reflection with writing days, photos, favourites and a
 * little activity pattern.
 */
export function Calendar({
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

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-4 py-8 sm:px-8 md:py-10">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-[26px] font-semibold tracking-[-0.02em]">{mode === "month" ? monthTitle(month) : yearKey}</h1>
        <div className="seg" role="group" aria-label="View">
          {(["month", "year"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "month" ? "Month" : "Year"}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          <ToolButton onClick={() => shift(-1)} aria-label={mode === "month" ? "Previous month" : "Previous year"} className="w-8 px-0">
            ‹
          </ToolButton>
          <ToolButton onClick={() => pick(todayKey)}>Today</ToolButton>
          <ToolButton onClick={() => shift(1)} aria-label={mode === "month" ? "Next month" : "Next year"} className="w-8 px-0">
            ›
          </ToolButton>
        </div>
      </div>

      {chips.length > 1 && (
        <div role="group" aria-label="Journal" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1">
          {[{ key: "all", name: "All" }, ...chips].map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={filter === c.key}
              onClick={() => setFilter(c.key)}
              className={`h-8 shrink-0 border px-3 text-[13px] font-medium ${filter === c.key ? "border-ink bg-ink text-paper" : "border-hair bg-sheet hover:border-ink"}`}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-5">
        {mode === "month" ? (
          <MonthGrid month={month} today={todayKey} selected={selected} byDay={byDay} weekStart={weekStart} files={files} custom={customMoods} onPick={pick} />
        ) : (
          <YearGrid year={month.getFullYear()} today={todayKey} byDay={byDay} weekStart={weekStart} custom={customMoods} onPick={(d) => (pick(d), setMode("month"))} />
        )}
        {mode === "year" && (
          <p className="font-mono text-[12px] text-muted">
            {yearDays.length} {yearDays.length === 1 ? "day" : "days"} written in {yearKey} · longest run {longestRun(yearDays)} days · pick a square to see
            that day
          </p>
        )}
        {mode === "month" && (
          <section aria-label={pageDate(selected)} className="flex flex-col gap-2">
            {destination && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Write in journal"
                  className="h-10 max-w-full border border-hair bg-paper px-2 text-sm"
                  value={destination.id}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  {eligible.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.data.name}
                      {j.data.volume > 1 ? " " + j.data.volume : ""}
                    </option>
                  ))}
                </select>
                <button className="action primary" onClick={() => onOpen(destination.id, selected)}>
                  + Write an entry
                </button>
              </div>
            )}
            {(byDay.get(selected) ?? []).length === 0 ? (
              <p className="font-mono text-[12.5px] text-muted">
                {pageDate(selected)} ·{" "}
                {selected > todayKey ? "Future date" : !destination ? "Choose an active journal with space for a new entry." : "Nothing written yet."}
              </p>
            ) : (
              (byDay.get(selected) ?? []).map((p) => {
                const mood = moodOf(p.data.mood, customMoods);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpen(p.data.journal, p.data.day)}
                    className="flex flex-col gap-1 border-b border-hair px-1 py-3 text-left hover:bg-side"
                  >
                    <span className="flex flex-wrap items-center gap-2 font-mono text-[12px] text-muted">
                      {pageDate(p.data.day)} · {nameOf(p)}
                      {mood && (
                        <span className="inline-flex items-center gap-1 text-ink">
                          <span aria-hidden className="inline-block size-2 border border-ink" style={{ background: mood.color }} />
                          {mood.label}
                        </span>
                      )}
                      {!!photoPrints(p.data.prints, files).length && <span>· {photoPrints(p.data.prints, files).length} photo</span>}
                    </span>
                    <span className="text-[14.5px] leading-[1.45]">{firstLine(p.data.body) || "Nothing written yet."}</span>
                  </button>
                );
              })
            )}
          </section>
        )}
      </div>

      {mode === "month" && (
        <section aria-labelledby="reflection-h" className="reflection">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hair px-4 py-3">
            <h2 id="reflection-h" className="text-[15px] font-semibold">
              {monthTitle(month)} reflection
            </h2>
            <span className="journal-run" data-milestone={stats.run >= 7 || undefined}>{stats.run} day run</span>
          </div>
          <div className="reflection-grid border-0">
            <div>
              <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Written</div>
              <div className="mt-1 text-[22px] font-semibold leading-none">{stats.days}<span className="ml-1 text-[12px] font-normal text-muted">days</span></div>
            </div>
            <div>
              <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Words</div>
              <div className="mt-1 text-[22px] font-semibold leading-none">{stats.words.toLocaleString()}</div>
            </div>
            <div>
              <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Photos</div>
              <div className="mt-1 text-[22px] font-semibold leading-none">{stats.photos}</div>
            </div>
            <div>
              <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Favourites</div>
              <div className="mt-1 text-[22px] font-semibold leading-none">{inMonth.filter((p) => p.data.starred).length}</div>
            </div>
          </div>
          <div className="flex flex-col gap-4 border-t border-hair p-4 sm:flex-row sm:items-start sm:gap-6">
            <div className="min-w-0 flex-1">
              <h3 className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Activity pattern</h3>
              <div className="reflection-activity" role="img" aria-label={`Days written in ${monthTitle(month)}: ${stats.days}`}>
                {monthGrid(month, weekStart).map((day) => {
                  const w = wordsByDay.get(day) ?? 0;
                  const lv = day.startsWith(monthKey) ? (w === 0 ? 0 : w < 25 ? 1 : w < 60 ? 2 : w < 120 ? 3 : 4) : 0;
                  return <i key={day} data-lv={lv} title={`${pageDate(day)}${w ? ` · ${w} words` : ""}`} style={!day.startsWith(monthKey) ? { opacity: 0.3 } : undefined} />;
                })}
              </div>
              <p className="mt-2 font-mono text-[10.5px] text-muted">Each square is a day; darker squares hold more words.</p>
              {moodCounts.length > 0 && (
                <div className="mt-4">
                  <h3 className="mb-1.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Mood pattern</h3>
                  <ul className="flex flex-col gap-1">
                    {moodCounts.map(({ info, n }) => (
                      <li key={info.id} className="flex items-center gap-2 text-[12px]">
                        <MoodSymbol id={info.id} size={10} className="shrink-0" />
                        <span className="w-16 shrink-0 truncate">{info.label}</span>
                        <span className="reflection-mood-track">
                          <i style={{ width: `${Math.max(8, Math.round((n / topMoodCount) * 100))}%`, background: info.color }} />
                        </span>
                        <span className="w-5 shrink-0 text-right font-mono text-[11px] text-muted">{n}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Favourite entries</h3>
              {favorites.length === 0 ? (
                <p className="text-[13px] text-muted">Star an entry with ★ and it will wait for you here.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {favorites.map((p) => {
                    const m = moodOf(p.data.mood, customMoods);
                    const thumbs = photoPrints(p.data.prints, files).slice(0, 2).map((pr) => ({ pr, rec: files.get(pr.file)?.data }));
                    return (
                      <li key={p.id}>
                        <button type="button" className="reflection-fav" onClick={() => onOpen(p.data.journal, p.data.day)}>
                          {thumbs.length > 0 && (
                            <span className="flex shrink-0 gap-1">
                              {thumbs.map(({ pr, rec }) => (
                                <PhotoThumb key={pr.file} id={pr.file} rec={rec} size={34} />
                              ))}
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-muted">
                              <span aria-hidden>★</span>
                              {pageDate(p.data.day)}
                              {m && (
                                <span className="inline-flex items-center gap-1">
                                  · <MoodSymbol id={m.id} size={9} /> {m.label}
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 block text-[13px] leading-[1.4]">{firstLine(p.data.body, 68) || "Drawing"}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
          {monthPhotos.length > 0 && (
            <div className="border-t border-hair p-4">
              <h3 className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Photo memories</h3>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {monthPhotos.slice(0, 8).map(({ pr, rec, day, key, journal }) => (
                  <button key={key} type="button" className="reflection-photo" onClick={() => onOpen(journal, day)} title={pageDate(day)}>
                    <PhotoThumb id={pr.file} rec={rec} size={64} />
                    {pr.caption && <span className="truncate">{pr.caption}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

type MoodLookup = (id?: string) => { id: string; label: string; color: string } | undefined;

function MonthGrid({
  month,
  today,
  selected,
  byDay,
  weekStart,
  files,
  custom,
  onPick,
}: {
  month: Date;
  today: string;
  selected: string;
  byDay: Map<string, Entry<Page>[]>;
  weekStart: "monday" | "sunday";
  files: Map<string, { data: FileRec }>;
  custom: { id: string; label: string; color: string }[];
  onPick: (day: string) => void;
}) {
  const days = monthGrid(month, weekStart);
  const key = localDay(month).slice(0, 7);
  const mood: MoodLookup = (id) => moodOf(id, custom);
  return (
    <div role="grid" aria-label={monthTitle(month)} className="border border-hair">
      <div role="row" className="grid grid-cols-7 border-b border-hair font-mono text-[11.5px] text-muted">
        {(weekStart === "sunday" ? ["S", "M", "T", "W", "T", "F", "S"] : ["M", "T", "W", "T", "F", "S", "S"]).map((d, i) => (
          <span key={i} role="columnheader" className="py-1.5 text-center">
            {d}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((day, i) => {
          const list = byDay.get(day) ?? [];
          const written = list.length > 0;
          const out = !day.startsWith(key);
          const m = list.map((p) => mood(p.data.mood)).find(Boolean);
          const photos = list.flatMap((p) => photoPrints(p.data.prints, files).map((pr) => ({ pr, rec: files.get(pr.file)?.data })));
          const hasDoodle = list.some((p) => !!p.data.doodle?.length);
          return (
            <button
              key={day}
              type="button"
              role="gridcell"
              aria-selected={day === selected}
              aria-label={`${pageDate(day)}${written ? `, written${m ? `, mood ${m.label.toLowerCase()}` : ""}${photos.length ? `, ${photos.length} photo${photos.length === 1 ? "" : "s"}` : ""}` : ""}${day === today ? ", today" : ""}`}
              onClick={() => onPick(day)}
              data-written={written || undefined}
              className={`journal-calendar-day relative flex aspect-square flex-col items-start justify-between overflow-hidden p-1.5 text-left sm:aspect-[4/3] sm:p-2 ${i % 7 ? "border-l border-hair" : ""} ${i >= 7 ? "border-t border-hair" : ""} ${
                day === selected ? "outline-2 -outline-offset-2 outline-ink" : "hover:bg-side"
              } ${out ? "text-muted opacity-60" : ""} ${written && !m ? "cal-written" : ""}`}
              style={m ? { background: `color-mix(in srgb, ${m.color} 15%, var(--color-paper))` } : undefined}
            >
              <span className="flex w-full items-start justify-between gap-1">
                <span className={`text-[13px] font-medium ${day === today ? "bg-ink px-1 text-paper" : ""}`}>{dayToDate(day).getDate()}</span>
                {m && (
                  <span className="cal-mood-symbol" title={m.label}>
                    <MoodSymbol id={m.id} size={11} />
                  </span>
                )}
              </span>
              {written && (
                <span className="journal-calendar-bloom flex w-full flex-wrap items-end gap-1" style={{ animationDelay: `${Math.min(i, 20) * 12}ms` }}>
                  {photos.slice(0, 2).map(({ pr, rec }) => (
                    <PhotoThumb key={pr.file} id={pr.file} rec={rec} size={22} />
                  ))}
                  {hasDoodle && <span aria-hidden className="cal-type-dot" data-type="doodle" title="Has a drawing" />}
                  {!photos.length && !hasDoodle && !m && <span aria-hidden className="cal-written-dot" />}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function YearGrid({
  year,
  today,
  byDay,
  weekStart,
  custom,
  onPick,
}: {
  year: number;
  today: string;
  byDay: Map<string, Entry<Page>[]>;
  weekStart: "monday" | "sunday";
  custom: { id: string; label: string; color: string }[];
  onPick: (day: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {MONTH_NAMES.map((name, m) => {
        const first = new Date(year, m, 1);
        const key = localDay(first).slice(0, 7);
        const cells = monthGrid(first, weekStart);
        const last = cells.reduce((at, d, i) => (d.startsWith(key) ? i : at), 0);
        return (
          <div key={name} className="border border-hair p-2.5">
            <p className="mb-1.5 text-[12.5px] font-semibold">{name}</p>
            <div className="grid grid-cols-7 gap-[3px]">
              {cells.slice(0, Math.ceil((last + 1) / 7) * 7).map((day) => {
                const mood = (byDay.get(day) ?? []).map((p) => moodOf(p.data.mood, custom)).find(Boolean);
                const { ariaLabel, ariaCurrent } = yearDayA11y(day, today, byDay.has(day), mood?.label);
                return day.startsWith(key) ? (
                  <button
                    key={day}
                    type="button"
                    aria-current={ariaCurrent}
                    aria-label={ariaLabel}
                    title={mood ? `${pageDate(day)} · ${mood.label}` : pageDate(day)}
                    onClick={() => onPick(day)}
                    className={`aspect-square border ${byDay.has(day) ? "border-ink" : "border-hair"} ${day === today ? "outline-1 outline-offset-1 outline-ink" : ""}`}
                    style={mood ? { background: `color-mix(in srgb, ${mood.color} 55%, var(--color-paper))` } : byDay.has(day) ? { background: "color-mix(in srgb, var(--color-ink) 72%, var(--color-paper))" } : undefined}
                  />
                ) : (
                  <span key={day} />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
