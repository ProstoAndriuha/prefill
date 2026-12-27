import { entryText } from "../journal/entries";
import { fileKind, fileUrl } from "../journal/files";
import type { FileRec } from "../journal/types";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { matches, pageDate, parseDay, searchTerms, snippet } from "../journal/look";
import type { Journals } from "../journal/store";
import type { Entry, Page } from "../journal/types";
import { Kbd } from "../ui";
import { seriesList, seriesOf } from "./Calendar";
import { handOffTo } from "../cross";

const PAGE_SIZE = 60;

/**
 * Search every page on this device. Pages are decrypted here already, so the words never
 * leave it. A date typed in ("march 3", "last friday") offers to go to that day.
 */
export function Search({
  initial,
  store,
  today,
  onOpen,
  onGoto,
  onClose,
}: {
  initial: string;
  store: Journals;
  today: Date;
  onOpen: (journal: string, day: string) => void;
  onGoto: (day: string) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState(initial);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const invalidRange = Boolean(from && to && from > to);
  const dateErrorId = useId();
  const text = (p: Page) => entryText(p, (id) => store.files.get(id)?.data.name ?? "");
  const photos = (p: Page) =>
    (p.prints ?? []).filter((x) => {
      const rec = store.files.get(x.file)?.data;
      return rec && fileKind(rec.mime, rec.name) === "image";
    });
  const [q, setQ] = useState("");
  const [series, setSeries] = useState("all");
  const [active, setActive] = useState(0);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    if (initial === "Recent") input.current?.focus();
    return () => el.close();
  }, [initial]);

  const journals = useMemo(() => new Map(store.journals.map((j) => [j.id, j])), [store.journals]);
  const terms = searchTerms(q);
  const day = parseDay(q, today);
  const hits = useMemo(() => {
    const out: Entry<Page>[] = [];
    if (invalidRange) return out;
    for (const p of store.pages) {
      const j = journals.get(p.data.journal);
      if (!j || (series !== "all" && seriesOf(j) !== series)) continue;
      if ((from && p.data.day < from) || (to && p.data.day > to)) continue;
      if (
        (kind === "Starred" && !p.data.starred) ||
        (kind === "Photos" && !photos(p.data).length) ||
        (kind === "Drawings" && !p.data.doodle?.length) ||
        (kind === "Files" && !p.data.prints?.length)
      )
        continue;
      if (!terms.length || matches(text(p.data), terms)) out.push(p);
    }
    return out.sort((a, b) => b.data.day.localeCompare(a.data.day) || a.id.localeCompare(b.id));
    // terms is derived from q
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, kind, from, to, invalidRange, series, store.pages, journals, store.files]);

  const shown = Math.min(hits.length, limit);
  const hasMore = shown < hits.length;
  const resetResults = () => {
    setActive(0);
    setLimit(PAGE_SIZE);
    if (list.current) list.current.scrollTop = 0;
  };

  type Row = { key: string; run: () => void; view: React.ReactNode };
  const rows: Row[] = [];
  // With a journal or date filter, Enter should only open matching entries.
  const allowShortcuts = series === "all" && !from && !to;
  if (allowShortcuts && !q.trim() && kind === "Recent") {
    const quick: [string, string, () => void][] = [
      ["Notes", "Capture a note", () => void handOffTo("notes", "/notes/?new=page")],
      ["Tasks", "Add a task", () => void handOffTo("tasks", "/tasks/?new=1")],
      ["Drive", "Upload a file", () => void handOffTo("drive")],
    ];
    for (const [appName, label, run] of quick)
      rows.push({
        key: "quick-" + label,
        run,
        view: (
          <span className="flex flex-col gap-0.5">
            <span className="font-mono text-[11.5px] text-muted">Quick action · {appName}</span>
            <span className="text-[14.5px] font-medium">{label}</span>
          </span>
        ),
      });
  }
  if (allowShortcuts && day)
    rows.push({
      key: "goto",
      run: () => onGoto(day),
      view: (
        <span className="flex flex-col gap-0.5">
          <span className="font-mono text-[11.5px] text-muted">Go to</span>
          <span className="text-[14.5px] font-medium">
            {pageDate(day)} {day.slice(0, 4)}
          </span>
        </span>
      ),
    });
  for (const p of hits.slice(0, shown)) {
    const j = journals.get(p.data.journal)?.data;
    rows.push({
      key: p.id,
      run: () => onOpen(p.data.journal, p.data.day),
      view: (
        <span className="flex flex-col gap-0.5">
          <span className="font-mono text-[11.5px] text-muted">
            {j ? `${j.name || "Untitled"}${j.volume > 1 ? ` ${j.volume}` : ""}` : ""} · {pageDate(p.data.day)} {p.data.day.slice(0, 4)}
          </span>
          {kind === "Photos" && (
            <span className="grid grid-cols-2 gap-1">
              {photos(p.data).map((x) => (
                <Thumbnail key={x.file} id={x.file} rec={store.files.get(x.file)!.data} caption={x.caption} />
              ))}
            </span>
          )}
          <span className="text-[14px] leading-[1.45]">
            {snippet(text(p.data) || "Drawing", terms).map((s, i) =>
              s.hit ? (
                <mark key={i} className="bg-ink px-px text-paper">
                  {s.text}
                </mark>
              ) : (
                <span key={i}>{s.text}</span>
              ),
            )}
          </span>
        </span>
      ),
    });
  }
  const at = Math.min(active, Math.max(rows.length - 1, 0));

  useEffect(() => {
    list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return (e.preventDefault(), onClose());
    if (e.key === "ArrowDown") setActive(Math.max(0, Math.min(at + 1, rows.length - 1)));
    else if (e.key === "ArrowUp") setActive(Math.max(at - 1, 0));
    else if (e.key === "Enter" && rows[at]) rows[at].run();
    else return;
    e.preventDefault();
  };

  const chips = seriesList(store.journals);
  return (
    <dialog
      onMouseDown={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) onClose();
      }}
      ref={dialog}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-modal="true"
      aria-label="Search journals"
      className="m-auto flex h-dvh max-h-none w-full max-w-none flex-col bg-paper text-ink backdrop:bg-ink/30 md:h-auto md:max-h-[70vh] md:max-w-[620px] md:border md:border-ink md:shadow-[4px_4px_0_var(--color-ink)]"
    >
      <div className="flex items-center gap-2 border-b border-ink px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3">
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
      )}
      <div className="space-y-2 border-b border-hair px-4 py-2">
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
      {!invalidRange && !rows.length && <p className="p-4 text-sm text-muted">No entries match these filters.</p>}
      <ul ref={list} id="search-results" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto">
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
      </div>
    </dialog>
  );
}

function Thumbnail({ id, rec, caption }: { id: string; rec: FileRec; caption?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let current = true;
    void fileUrl(id, rec)
      .then((src) => {
        if (current) setUrl(src);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [id, rec]);
  return url ? <img className="aspect-square w-full object-cover" alt={caption || rec.name} src={url} /> : <span>{rec.name}</span>;
}
