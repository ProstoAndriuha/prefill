import { firstLine, monthGrid, monthTitle, pageDate } from "../journal/look";
import { moodOf, MoodSymbol, PhotoThumb, photoPrints } from "./MoodBits";
import type { CalendarModel } from "./useCalendarController";
export function CalendarDates({ c }: { c: CalendarModel }) {
  const {
    onOpen,
    weekStart,
    customMoods,
    files,
    mode,
    month,
    monthKey,
    inMonth,
    stats,
    favorites,
    monthPhotos,
    moodCounts,
    topMoodCount,
    wordsByDay,
  } = c;
  return (
<>{mode === "month" && (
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
      )}</>
  );
}
