import { Icon } from "../icons";
import { backlinks } from "../notes/links";
import type { Entry, Page } from "../notes/types";

/** The pages that link to this one, or embed it. Computed in the browser from the decrypted pages. */
export function Backlinks({ id, pages, open }: { id: string; pages: Map<string, Entry<Page>>; open: (id: string) => void }) {
  const from = backlinks(pages.values(), id);
  if (!from.length) return null;
  return (
    <section aria-label="Linked from" className="reading-backlinks mt-12 border-t border-hair pt-4">
      <h2 className="m-0 mb-2 font-mono text-[12px] font-medium tracking-wide text-muted uppercase">Linked from {from.length === 1 ? "1 page" : `${from.length} pages`}</h2>
      <ul className="m-0 flex list-none flex-col p-0">
        {from.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => open(p.id)} className="flex w-full items-center gap-2 px-1 py-1.5 text-left text-[14px] hover:bg-ink hover:text-paper">
              <Icon name="file" />
              <span className="truncate">{p.data.title || "Untitled"}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
