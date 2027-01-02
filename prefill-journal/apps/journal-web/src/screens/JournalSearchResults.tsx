import type { SearchModel } from "./useSearchController";
import { PAGE_SIZE } from "./useSearchController";
export function JournalSearchResults({ c }: { c: SearchModel }) {
  const {
    invalidRange,
    setActive,
    limit,
    setLimit,
    input,
    list,
    hits,
    shown,
    hasMore,
    rows,
    at,
  } = c;
  return (
<><ul ref={list} id="search-results" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto">
        {rows.map((r, i) => (
          <li
            key={r.key}
            id={`sr-${i}`}
            data-i={i}
            role="option"
            aria-selected={i === at}
            onMouseMove={() => setActive(i)}
            onClick={r.run}
            className={`cursor-pointer border-b border-hair px-4 py-3 ${i === at ? "bg-side" : ""}`}
          >
            {r.view}
          </li>
        ))}
      </ul>
      <div hidden={invalidRange} className="flex shrink-0 items-center justify-between gap-3 border-t border-hair px-4 py-2 pb-[max(8px,env(safe-area-inset-bottom))]">
        <p role="status" className="font-mono text-[11.5px] text-muted">
          {hasMore
            ? `Showing ${shown} of ${hits.length} pages · searched on this device`
            : `${hits.length} ${hits.length === 1 ? "page" : "pages"} · searched on this device`}
        </p>
        {hasMore && (
          <button
            type="button"
            aria-controls="search-results"
            className="h-11 shrink-0 border border-ink px-3 text-sm font-medium"
            onClick={() => {
              if (limit + PAGE_SIZE >= hits.length) input.current?.focus({ preventScroll: true });
              setLimit(limit + PAGE_SIZE);
            }}
          >
            Show more
          </button>
        )}
      </div></>
  );
}
