import { firstLine, memoryCandidates, onThisDay, pageDate, pickMemory } from "../journal/look";
import type { Journals } from "../journal/store";
import type { Page } from "../journal/types";
import { ToolButton } from "../ui";
import { moodOf, PhotoThumb, photoPrints } from "./MoodBits";

/** A quiet place to rediscover earlier entries. */
export function Memories({
  store,
  today,
  onOpen,
  lastSurprise,
  onSurprise,
}: {
  store: Journals;
  today: Date;
  onOpen: (journal: string, day: string) => void;
  lastSurprise?: Pick<Page, "journal" | "day">;
  onSurprise: (journal: string, day: string) => void;
}) {
  const custom = store.settings.customMoods ?? [];
  const surprise = memoryCandidates(store.pages, today);
  const nameOf = (p: Page) => {
    const j = store.journals.find((x) => x.id === p.journal)?.data;
    return j ? `${j.name || "Untitled"}${j.volume > 1 ? ` ${j.volume}` : ""}` : "";
  };
  const memories = store.settings.onThisDay ? onThisDay(store.pages, today) : [];
  const starred = store.pages.filter((p) => p.data.starred).sort((a, b) => b.data.updated - a.data.updated).slice(0, 12);
  const photos = store.pages
    .filter((p) => photoPrints(p.data.prints, store.files).length > 0)
    .sort((a, b) => (a.data.day < b.data.day ? 1 : -1))
    .slice(0, 12);

  const row = (p: (typeof store.pages)[number]) => {
    const mood = moodOf(p.data.mood, custom);
    const ps = photoPrints(p.data.prints, store.files);
    return (
      <button key={p.id} type="button" className="memory-row" onClick={() => onOpen(p.data.journal, p.data.day)}>
        <span className="flex items-center gap-2 font-mono text-[11.5px] text-muted">
          {pageDate(p.data.day)} {p.data.day.slice(0, 4)} · {nameOf(p.data)}
          {mood && (
            <span className="inline-flex items-center gap-1 text-ink">
              <span aria-hidden className="inline-block size-2 border border-ink" style={{ background: mood.color }} />
              {mood.label}
            </span>
          )}
          {p.data.starred && <span aria-label="Starred">★</span>}
        </span>
        <span className="flex items-center gap-2">
          {ps.slice(0, 2).map((pr) => (
            <PhotoThumb key={pr.file} id={pr.file} rec={store.files.get(pr.file)?.data} size={34} />
          ))}
          <span className="min-w-0 flex-1 text-[14px] leading-[1.45]">{firstLine(p.data.body, 90) || "A drawing"}</span>
        </span>
      </button>
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-4 py-7 sm:px-8">
      <div>
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">Journal · memories</p>
        <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.02em]">Look back</h1>
      </div>
      <section aria-labelledby="mem-surprise" className="flex flex-col gap-2">
        <h2 id="mem-surprise" className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">A random memory</h2>
        {surprise.length ? (
          <ToolButton
            type="button"
            className="self-start"
            onClick={() => {
              const page = pickMemory(surprise, lastSurprise);
              if (page) onSurprise(page.data.journal, page.data.day);
            }}
          >
            Surprise me
          </ToolButton>
        ) : (
          <p className="text-[13.5px] text-muted">There are no earlier entries to revisit yet.</p>
        )}
      </section>
      <section aria-labelledby="mem-otd" className="flex flex-col gap-2">
        <h2 id="mem-otd" className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">On this day</h2>
        {memories.length ? (
          <div className="memories-card">{memories.map(row)}</div>
        ) : (
          <p className="text-[13.5px] text-muted">Nothing from this date in earlier years yet. It will appear here when there is.</p>
        )}
      </section>
      <section aria-labelledby="mem-star" className="flex flex-col gap-2">
        <h2 id="mem-star" className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">Starred entries</h2>
        {starred.length ? <div className="memories-card">{starred.map(row)}</div> : <p className="text-[13.5px] text-muted">Star the entries you want to find again.</p>}
      </section>
      <section aria-labelledby="mem-photos" className="flex flex-col gap-2">
        <h2 id="mem-photos" className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">Pages with photos</h2>
        {photos.length ? <div className="memories-card">{photos.map(row)}</div> : <p className="text-[13.5px] text-muted">Add a photo to a page and it gathers here.</p>}
      </section>
    </div>
  );
}
