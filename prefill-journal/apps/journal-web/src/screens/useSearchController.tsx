import { entryText } from "../journal/entries";
import { fileKind, fileUrl } from "../journal/files";
import type { FileRec } from "../journal/types";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { matches, pageDate, parseDay, searchTerms, snippet } from "../journal/look";
import type { Journals } from "../journal/store";
import type { Entry, Page } from "../journal/types";
import { seriesList, seriesOf } from "./calendarSeries";
import { handOffTo } from "../cross";

export const PAGE_SIZE = 60;

export function Thumbnail({ id, rec, caption }: { id: string; rec: FileRec; caption?: string }) {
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

export function useSearchController({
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
  return {
    __model: true as const,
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
    kind,
    setKind,
    from,
    setFrom,
    to,
    setTo,
    invalidRange,
    dateErrorId,
    setActive,
    limit,
    setLimit,
    list,
    hits,
    shown,
    hasMore,
    dialog,
  };
}

export type SearchModel = Extract<ReturnType<typeof useSearchController>, { __model: true }>;
