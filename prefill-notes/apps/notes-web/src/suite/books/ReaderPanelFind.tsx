import type { useReaderController } from "./useReaderController";

import { colors } from "./model";

export function ReaderPanelFind({ c, source }: { c: ReturnType<typeof useReaderController>; source: NonNullable<ReturnType<typeof useReaderController>["source"]> }) {
  const {
    panel,
    query,
    find,
    hits,
    skippedPages,
    retry,
    searching,
    highlight,
    go,
  } = c;
  return (
    <>{panel === "Find" && (
                  <>
                    <input
                      autoFocus
                      type="search"
                      aria-label="Find in book"
                      placeholder="Find in book"
                      value={query}
                      onChange={(e) => find(e.target.value)}
                    />
                    {searching
                      ? "Searching…"
                      : skippedPages > 0
                        ? (
                          <div role="status">
                            Search incomplete: {skippedPages} {skippedPages === 1 ? "page" : "pages"} could not be searched.{" "}
                            <button onClick={() => retry((n) => n + 1)}>Retry search</button>
                          </div>
                        )
                        : query.trim() && !hits.length
                          ? "No matches. Scanned pages may have no searchable text."
                          : null}
                    {hits.map((h) => (
                      <button
                        key={h.page}
                        onClick={() => {
                          highlight({
                            id: "find",
                            page: h.page,
                            segments: [h.segment],
                            kind: "Highlight",
                            color: colors.Blue,
                            updated: Date.now(),
                          });
                          go(h.page, 0, true, "find");
                        }}
                      >
                        <small>{source.labels[h.page]}</small>
                        <p>{h.text}</p>
                      </button>
                    ))}
                  </>
                )}</>
  );
}
