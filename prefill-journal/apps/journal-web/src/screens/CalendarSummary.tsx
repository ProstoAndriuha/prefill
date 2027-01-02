import { firstLine, longestRun, pageDate } from "../journal/look";
import { moodOf, photoPrints } from "./MoodBits";
import { MonthGrid, YearGrid } from "./CalendarGrids";
import type { CalendarModel } from "./useCalendarController";
export function CalendarSummary({ c }: { c: CalendarModel }) {
  const {
    onOpen,
    todayKey,
    weekStart,
    customMoods,
    files,
    setTarget,
    mode,
    setMode,
    selected,
    month,
    byDay,
    pick,
    eligible,
    destination,
    yearKey,
    yearDays,
    nameOf,
  } = c;
  return (
<><div className="flex flex-col gap-5">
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
      </div></>
  );
}
