import { Kbd } from "../ui";
import type { SearchModel } from "./useSearchController";
export function JournalSearchControls({ c }: { c: SearchModel }) {
  const {
    onClose,
    q,
    setQ,
    series,
    setSeries,
    input,
    resetResults,
    rows,
    at,
    onKey,
    chips,
  } = c;
  return (
<><div className="flex items-center gap-2 border-b border-ink px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3">
        <input
          ref={input}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            resetResults();
          }}
          onKeyDown={onKey}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls="search-results"
          aria-activedescendant={rows[at] ? `sr-${at}` : undefined}
          aria-label="Search journals"
          placeholder="Search journals, or a date like march 3"
          className="h-10 min-w-0 flex-1 border border-ink bg-sheet px-3 text-[15px] outline-none"
          enterKeyHint="search"
        />
        <button type="button" onClick={onClose} className="h-10 px-2 text-[14px] font-medium underline">
          Cancel
        </button>
        <span className="hidden md:inline">
          <Kbd>Esc</Kbd>
        </span>
      </div>
      {chips.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto border-b border-hair px-4 py-2">
          {[{ key: "all", name: "Any journal" }, ...chips].map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={series === c.key}
              onClick={() => {
                if (series === c.key) return;
                setSeries(c.key);
                resetResults();
              }}
              className={`h-7 shrink-0 border px-2.5 text-[12.5px] font-medium ${series === c.key ? "border-ink bg-ink text-paper" : "border-hair bg-sheet"}`}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}</>
  );
}
