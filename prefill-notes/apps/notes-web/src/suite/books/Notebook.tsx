import { useState, useRef, useLayoutEffect } from "react";
import { download, type Item } from "../storage";
import { noteNumbers, readingOrder, bookKey, title, colors, tags, type Mark } from "./model";
import { hasActiveNotebookFilters } from "./notebook-filters";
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
    [notes, include] = useState(true);
  useLayoutEffect(() => {
    const host = el.current?.closest("main,aside");
    if (host && filters) host.scrollTop = filters.top;
  }, []);
  useLayoutEffect(() => {
    const host = el.current?.closest("main,aside");
    const keep = () => lib.filters.set(scope, { file, tag, page, q, kind, color, top: host?.scrollTop || 0 });
    keep();
    host?.addEventListener("scroll", keep);
    return () => host?.removeEventListener("scroll", keep);
  }, [scope, file, tag, page, q, kind, color]);
  const [chosen, pick] = useState<string[]>([]);
  const hasFilters = hasActiveNotebookFilters({ file, tag, page, kind, color }, Boolean(edit));
  function resetFilters() {
    filter("");
    chooseTag("");
    choosePage("");
    setKind("");
    paint("");
  }
  const all = items.flatMap((i) =>
    (lib.books.get(bookKey(i))?.marks || [])
      .filter((m) => !m.deleted)
      .map((m) => ({ m, i, name: title(i, lib.books.get(bookKey(i))) })),
  );
  const rows = all
    .filter(
      ({ m, name, i }) =>
        (!file || bookKey(i) === file) &&
        (!tag || tags(m.tags).includes(tag)) &&
        (!page || String(m.page + 1) === page) &&
        (!kind || m.kind === kind) &&
        (!color || m.color === color) &&
        [name, m.note, m.quote, m.tags, m.page + 1].join(" ").toLowerCase().includes(q.toLowerCase()),
    )
    .sort((a, b) => (edit ? readingOrder(a.m, b.m) : b.m.updated - a.m.updated));
  function save(json: boolean) {
    const entries = rows
      .filter(({ m }) => !chosen.length || chosen.includes(m.id))
      .map(({ m, name, i }) => ({
        ...m,
        before: undefined,
        segments: m.segments?.map(({ before: _before, after: _after, ...rest }) => rest),
        note: notes ? m.note : undefined,
        sketch: notes ? m.sketch : undefined,
        title: name,
        url: location.origin + "/books/read/" + bookKey(i) + "#" + m.id,
      }));
    const text = json
      ? JSON.stringify(entries, null, 2)
      : entries
          .map(
            (e) =>
              "### [" +
              e.title +
              " · " +
              (e.page + 1) +
              "](" +
              e.url +
              ")\n\n" +
              [e.kind, e.quote && "> " + e.quote, e.note, e.tags].filter(Boolean).join("\n\n"),
          )
          .join("\n\n");
    download("Notebook." + (json ? "json" : "md"), new Blob([text], { type: json ? "application/json" : "text/markdown" }));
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
          <select aria-label="Book" value={file} onChange={(e) => filter(e.target.value)}>
            <option value="">All books</option>
            {items.map((i) => (
              <option key={bookKey(i)} value={bookKey(i)}>
                {title(i, lib.books.get(bookKey(i)))}
              </option>
            ))}
          </select>
        )}
        <select aria-label="Tag" value={tag} onChange={(e) => chooseTag(e.target.value)}>
          <option value="">All tags</option>
          {[...new Set(all.flatMap(({ m }) => tags(m.tags)))].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select aria-label="Location" value={page} onChange={(e) => choosePage(e.target.value)}>
          <option value="">All locations</option>
          {[...new Set(all.map(({ m }) => m.page + 1))]
            .sort((a, b) => a - b)
            .map((n) => (
              <option key={n} value={n}>
                Page / section {n}
              </option>
            ))}
        </select>
        <select aria-label="Mark type" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All marks</option>
          {[...new Set(all.map((x) => x.m.kind))].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select aria-label="Color" value={color} onChange={(e) => paint(e.target.value)}>
          <option value="">All colors</option>
          {Object.entries(colors).map(([k, v]) => (
            <option key={k} value={v}>
              {k}
            </option>
          ))}
        </select>
        <button type="button" disabled={!hasFilters} onClick={resetFilters}>
          Reset filters
        </button>
      </div>
      {!rows.length ? (
        <p>{all.length ? "No matching marks." : "Select a passage to highlight it or add a note."}</p>
      ) : (
        <>
          <details>
            <summary>Export {chosen.length ? rows.filter((x) => chosen.includes(x.m.id)).length : rows.length} entries</summary>
            <small>Choose individual entries below or leave all unchecked for the filtered notebook.</small>
            <label>
              <input type="checkbox" checked={notes} onChange={(e) => include(e.target.checked)} /> Include private notes
            </label>
            <button onClick={() => save(false)}>Markdown</button>
            <button onClick={() => save(true)}>JSON</button>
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
