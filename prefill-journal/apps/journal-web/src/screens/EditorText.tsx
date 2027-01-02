import { hasPageContent } from "../journal/copies";
import { clock } from "../journal/look";
import { type Entry, type Page } from "../journal/types";


export function Body({ page }: { page?: Entry<Page> }) {
  if (page && !page.data.body.trim() && (page.data.prints?.length || page.data.doodle?.length)) return null;
  if (!page || !page.data.body.trim()) return <p className="text-[13.5px] leading-8 text-muted">Nothing written this day.</p>;
  return <p className={`ink ink-${page.data.pen ?? "fountain"} break-words whitespace-pre-wrap`}>{page.data.body}</p>;
}

export function Also({ page, onEntry }: { page: Entry<Page>; onEntry: (id: string) => void }) {
  if (!hasPageContent(page.data)) return null;
  return (
    <div className="mt-8 border-t border-dashed border-ink pt-2">
      <p className="font-mono text-[11px] leading-6 text-muted">Additional copy saved at {clock(page.data.updated)}</p>
      {page.data.body.trim() && <Body page={page} />}
      <button className="text-sm underline" onClick={() => onEntry(page.id)}>Copy options</button>
    </div>
  );
}
