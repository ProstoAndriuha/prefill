import { ChevronDown } from "../../../../../../prefill-web/src/shared/ChevronDown";
import { useState, useRef, useLayoutEffect } from "react";
import { download, type Item } from "../storage";
import { noteNumbers, readingOrder, bookKey, title, colors, tags, type Mark } from "./model";
import { buildNotebookExport, describeExportSelection } from "./notebook-export";
import { filterNotebookRows, hasActiveNotebookFilters } from "./notebook-filters";
import type { Library } from "./library";
export function Notebook({
  lib,
  items,
  jump,
  edit,
}: {
  lib: Library;
  items: Item[];
  jump: (i: Item, id: string) => void;
  edit?: (m: Mark) => void;
}) {
  const scope = edit ? bookKey(items[0]) : "library";
  const filters = lib.filters.get(scope);
  const el = useRef<HTMLDivElement>(null);
  const [file, filter] = useState(filters?.file || ""),
    [tag, chooseTag] = useState(filters?.tag || ""),
    [page, choosePage] = useState(filters?.page || "");
  const [q, search] = useState(filters?.q || ""),
    [kind, setKind] = useState(filters?.kind || ""),
    [color, paint] = useState(filters?.color || ""),
    [reviewOnly, setReviewOnly] = useState(Boolean(filters?.reviewOnly)),
    [notes, include] = useState(true);
  useLayoutEffect(() => {
    const host = el.current?.closest("main,aside");
    if (host && filters) host.scrollTop = filters.top;
  }, []);
  useLayoutEffect(() => {
    const host = el.current?.closest("main,aside");
    const keep = () =>
      lib.filters.set(scope, { file, tag, page, q, kind, color, reviewOnly, top: host?.scrollTop || 0 });
    keep();
    host?.addEventListener("scroll", keep);
    return () => host?.removeEventListener("scroll", keep);
  }, [scope, file, tag, page, q, kind, color, reviewOnly]);
  const [chosen, pick] = useState<string[]>([]);
  const hasFilters = hasActiveNotebookFilters({ file, tag, page, kind, color, reviewOnly }, Boolean(edit));
  function resetFilters() {
    filter("");
    chooseTag("");
    choosePage("");
    setKind("");
    paint("");
    setReviewOnly(false);
  }
  const all = items.flatMap((i) =>
    (lib.books.get(bookKey(i))?.marks || [])
      .filter((m) => !m.deleted)
      .map((m) => ({ m, i, bookKey: bookKey(i), name: title(i, lib.books.get(bookKey(i))) })),
  );
  const rows = filterNotebookRows(all, { file, tag, page, q, kind, color, reviewOnly }).sort((a, b) =>
    edit ? readingOrder(a.m, b.m) : b.m.updated - a.m.updated,
  );
  const exportRows = rows.map(({ m, name, i }) => ({ m, name, bookKey: bookKey(i) }));
  const selectionState = describeExportSelection(exportRows, chosen);
  function save(json: boolean) {
    const built = buildNotebookExport(exportRows, chosen, {
      json,
      includeNotes: notes,
      origin: location.origin,
    });
    if (!built) return;
    download(
      "Notebook." + (json ? "json" : "md"),
      new Blob([built.text], { type: json ? "application/json" : "text/markdown" }),
    );
  }
  return (
    <div className="bk-notebook" ref={el}>
      <input
        type="search"
        aria-label="Search notebook"
        placeholder="Search passages, notes, tags…"
        value={q}
        onChange={(e) => search(e.target.value)}
      />
      <div className="bk-line">
        {!edit && (
          <span className="reading-select"><select aria-label="Book" value={file} onChange={(e) => filter(e.target.value)}>
            <option value="">All books</option>
            {items.map((i) => (
              <option key={bookKey(i)} value={bookKey(i)}>
                {title(i, lib.books.get(bookKey(i)))}
              </option>
            ))}
          </select><ChevronDown /></span>
        )}
        <span className="reading-select"><select aria-label="Tag" value={tag} onChange={(e) => chooseTag(e.target.value)}>
          <option value="">All tags</option>
          {[...new Set(all.flatMap(({ m }) => tags(m.tags)))].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select><ChevronDown /></span>
        <span className="reading-select"><select aria-label="Location" value={page} onChange={(e) => choosePage(e.target.value)}>
          <option value="">All locations</option>
          {[...new Set(all.map(({ m }) => m.page + 1))]
            .sort((a, b) => a - b)
            .map((n) => (
              <option key={n} value={n}>
                Page / section {n}
              </option>
            ))}
        </select><ChevronDown /></span>
        <span className="reading-select"><select aria-label="Mark type" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All marks</option>
          {[...new Set(all.map((x) => x.m.kind))].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select><ChevronDown /></span>
        <span className="reading-select"><select aria-label="Color" value={color} onChange={(e) => paint(e.target.value)}>
          <option value="">All colors</option>
          {Object.entries(colors).map(([k, v]) => (
            <option key={k} value={v}>
              {k}
            </option>
          ))}
        </select><ChevronDown /></span>
        <label className="bk-review-filter">
          <input
            type="checkbox"
            checked={reviewOnly}
            onChange={(e) => setReviewOnly(e.target.checked)}
          />{" "}
          Needs review only
        </label>
        <button type="button" disabled={!hasFilters} onClick={resetFilters}>
          Reset filters
        </button>
      </div>
      {!rows.length ? (
        !all.length ? (
          <p>Select a passage to highlight it or add a note.</p>
        ) : reviewOnly ? (
          <p>
            No matching marks need review.{" "}
            <button type="button" onClick={() => setReviewOnly(false)}>
              Clear review filter
            </button>
          </p>
        ) : (
          <p>No matching marks.</p>
        )
      ) : (
        <>
          <details>
            <summary>Export {selectionState.exportableCount} entries</summary>
            {selectionState.statusText ? (
              <small>
                {selectionState.statusText}{" "}
                <button type="button" onClick={() => pick([])}>
                  Clear selection
                </button>
              </small>
            ) : (
              <small>Choose individual entries below or leave all unchecked for the filtered notebook.</small>
            )}
            <label>
              <input type="checkbox" checked={notes} onChange={(e) => include(e.target.checked)} /> Include private notes
            </label>
            <button type="button" disabled={!selectionState.canExport} onClick={() => save(false)}>
              Markdown
            </button>
            <button type="button" disabled={!selectionState.canExport} onClick={() => save(true)}>
              JSON
            </button>
          </details>
          {rows.map(({ i, m, name }) => (
            <article key={m.id} style={{ borderInlineStart: "4px solid " + m.color }}>
              <label className="bk-choose">
                <input
                  aria-label={"Select " + m.kind + " for export"}
                  type="checkbox"
                  checked={chosen.includes(m.id)}
                  onChange={(e) => pick(e.target.checked ? [...chosen, m.id] : chosen.filter((x) => x !== m.id))}
                />
              </label>
              <button onClick={() => jump(i, m.id)}>
                <small>
                  {!edit && name + " · "}
                  {m.note && m.segments?.length && !m.review
                    ? "#" + noteNumbers(lib.books.get(bookKey(i))!.marks).get(m.id) + " · "
                    : ""}
                  {m.kind}
                  {m.sketch?.length ? " + sketch" : ""} · {m.page + 1} {m.review && "· Needs review"}
                </small>
                {m.quote && <blockquote>{m.quote}</blockquote>}
                <p>{m.note}</p>
                <small>{m.tags}</small>
              </button>
              {edit && <button onClick={() => edit(m)}>Edit</button>}
            </article>
          ))}
        </>
      )}
    </div>
  );
}
