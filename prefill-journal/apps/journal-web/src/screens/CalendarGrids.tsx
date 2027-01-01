import { dayToDate, localDay, MONTH_NAMES, monthGrid, monthTitle, pageDate, yearDayA11y } from "../journal/look";
import type { Entry, FileRec, Page } from "../journal/types";
import { moodOf, MoodSymbol, PhotoThumb, photoPrints } from "./MoodBits";
import type { MoodLookup } from "./calendarSeries";

export function MonthGrid({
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

export function YearGrid({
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
