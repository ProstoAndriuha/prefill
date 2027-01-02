import type { SearchModel } from "./useSearchController";
export function JournalSearchFilters({ c }: { c: SearchModel }) {
  const {
    kind,
    setKind,
    from,
    setFrom,
    to,
    setTo,
    invalidRange,
    dateErrorId,
    resetResults,
    rows,
  } = c;
  return (
<><div className="space-y-2 border-b border-hair px-4 py-2">
        <div className="flex flex-wrap gap-1">
          {["Recent", "Starred", "Photos", "Drawings", "Files"].map((k) => (
            <button
              key={k}
              className="action"
              aria-pressed={kind === k}
              onClick={() => {
                if (kind === k) return;
                setKind(k);
                resetResults();
              }}
            >
              {k}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs">
          {["From", "Through"].map((name, i) => (
            <label key={name}>
              {name}
              <input
                type="date"
                aria-invalid={invalidRange || undefined}
                aria-describedby={invalidRange ? dateErrorId : undefined}
                aria-label={`${name} date`}
                className="block h-9 w-full min-w-0 border border-hair bg-sheet px-1"
                value={i ? to : from}
                onChange={(e) => {
                  (i ? setTo : setFrom)(e.target.value);
                  resetResults();
                }}
              />
            </label>
          ))}
        </div>
        {invalidRange && (
          <p id={dateErrorId} role="alert" className="border-l-2 border-ink pl-2 text-[13px]">
            Choose a start date on or before the end date.
          </p>
        )}
      </div>
      {!invalidRange && !rows.length && <p className="p-4 text-sm text-muted">No entries match these filters.</p>}</>
  );
}
