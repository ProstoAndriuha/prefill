
import { useEffect, useMemo, useRef, useState } from "react";

import { sources, searchCatalog, decodeBook, CatalogError, type CatalogSource, type DiscoveryBook, type SearchOptions } from "./catalog";
import { freeBooks } from "./free-books";

import "./discover.css";
import { EditionCover, Results, Interest, addUnique } from "./discover-tools";

export function useDiscoverController({ select, interests = [] }: { select: (book: DiscoveryBook) => void; interests?: Interest[] }) {
  const [draft, setDraft] = useState("");
  const [query, search] = useState("");
  const [openLibraryQuery, approveOpenLibrary] = useState("");
  const [source, setSource] = useState<CatalogSource | "all">("all");
  const [genre, setGenre] = useState("");
  const [language, setLanguage] = useState("");
  const [sort, setSort] = useState<"popular" | "new">("popular");
  const [filtersOpen, showFilters] = useState(false);
  const activeFilters = Number(source !== "all") + Number(!!genre) + Number(!!language) + Number(sort !== "popular");
  const [revision, retry] = useState(0);
  const [visible, show] = useState(18);
  const [results, setResults] = useState<Results>({});
  const [resultKey, setResultKey] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [online, connect] = useState(navigator.onLine);
  const controller = useRef<AbortController | null>(null);
  const key = JSON.stringify([query, source, genre, language, sort]);
  const enabled = useMemo(
    () =>
      sources.filter(
        (s) => (source === "all" || source === s) && (s !== "openlibrary" || (!!query && query === openLibraryQuery)),
      ),
    [source, query, openLibraryQuery],
  );
  useEffect(() => {
    const update = () => connect(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    show(18);
    setLoadingMore(false);
    if (!online) return () => abort.abort();
    setResultKey(key);
    setResults(Object.fromEntries(enabled.map((s) => [s, { books: [], next: null, status: "loading" }])));
    for (const s of enabled) {
      const options: SearchOptions = { source: s, q: query, page: 1, language, genre, sort };
      void searchCatalog(options, abort.signal)
        .then((page) => {
          if (abort.signal.aborted) return;
          const books = page.books.flatMap((value) => {
            const book = decodeBook(value, s, genre);
            return book ? [book] : [];
          });
          setResults((prev) => ({ ...prev, [s]: { books, next: page.next_page, status: "ready" } }));
        })
        .catch((error: unknown) => {
          if (abort.signal.aborted) return;
          const e = error instanceof CatalogError ? error : new CatalogError("This library is unavailable.");
          setResults((prev) => ({
            ...prev,
            [s]: { books: [], next: null, status: "error", error: e.message, retryAt: e.retryAt },
          }));
        });
    }
    return () => abort.abort();
  }, [key, enabled, query, language, genre, sort, revision, online]);

  const current = resultKey === key ? results : {};
  const pending = draft.trim() !== query;
  const local = freeBooks.filter((b) => {
    if (sort === "new" && online) return false;
    const q = draft.trim().toLocaleLowerCase();
    return (
      (!q || (b.title + " " + b.author + " " + b.category).toLocaleLowerCase().includes(q)) &&
      (source === "all" || source === "standard") &&
      (!genre || genre === b.category) &&
      (!language || language === "en")
    );
  });
  const remote = pending ? {} : current;
  const mixed: DiscoveryBook[] = [];
  // Interleave sources so that each library gets space near the top of the shelf.
  const lists = enabled.map((s) => remote[s]?.books || []);
  const count = Math.max(0, ...lists.map((list) => list.length));
  const orderedLocal = local;
  for (let i = 0; i < Math.max(count, orderedLocal.length); i++) {
    if (orderedLocal[i]) addUnique(mixed, orderedLocal[i]);
    for (const list of lists) if (list[i]) addUnique(mixed, list[i]);
  }
  const loading = !pending && online && enabled.some((s) => !current[s] || current[s]?.status === "loading");
  const failures = enabled.filter((s) => current[s]?.status === "error");
  const hasNext = enabled.some((s) => !!current[s]?.next);
  const selectedIds = new Set(interests.map((i) => i.id).filter(Boolean));
  const authors = new Set(interests.map((i) => i.author?.toLowerCase()).filter(Boolean));
  const preferredGenres = new Set(
    freeBooks
      .filter((b) => selectedIds.has(b.id) || interests.some((i) => i.title === b.title && i.author === b.author))
      .map((b) => b.category),
  );
  const recommendations =
    !query && !pending && source === "all" && !genre && !language
      ? mixed
          .filter((b) => !selectedIds.has(b.id) && (authors.has(b.author.toLowerCase()) || preferredGenres.has(b.category)))
          .slice(0, 4)
      : [];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const q = draft.trim().slice(0, 160);
    if (source === "all" || source === "openlibrary") approveOpenLibrary(q);
    if (q === query) retry((n) => n + 1);
    else search(q);
  }
  function clear() {
    setDraft("");
    search("");
    approveOpenLibrary("");
    setSource("all");
    setGenre("");
    setLanguage("");
    setSort("popular");
  }
  async function loadMore() {
    if (visible < mixed.length) {
      show((n) => n + 18);
      return;
    }
    const abort = controller.current;
    if (!abort || abort.signal.aborted || loadingMore || !online) return;
    setLoadingMore(true);
    await Promise.all(
      enabled.map(async (s) => {
        const next = current[s]?.next;
        if (!next) return;
        try {
          const page = await searchCatalog({ source: s, q: query, page: next, language, genre, sort }, abort.signal);
          if (abort.signal.aborted) return;
          const books = page.books.flatMap((value) => {
            const book = decodeBook(value, s, genre);
            return book ? [book] : [];
          });
          setResults((prev) => {
            const merged = [...(prev[s]?.books || [])];
            for (const book of books) addUnique(merged, book);
            return { ...prev, [s]: { books: merged, next: page.next_page, status: "ready" } };
          });
        } catch (error) {
          if (abort.signal.aborted) return;
          const e = error instanceof CatalogError ? error : new CatalogError("This library is unavailable.");
          setResults((prev) => ({ ...prev, [s]: { ...prev[s]!, status: "error", error: e.message, retryAt: e.retryAt } }));
        }
      }),
    );
    if (!abort.signal.aborted) {
      show((n) => n + 18);
      setLoadingMore(false);
    }
  }
  function card(b: DiscoveryBook) {
    return (
      <button className="bkd-card" key={b.id} aria-label={"Details for " + b.title} onClick={() => select(b)}>
        <EditionCover book={b} />
        <span className="bkd-card-title">{b.title}</span>
        <span className="bkd-card-author">{b.author}</span>
        <span className="bkd-card-meta">
          {b.sourceName}
          {b.canRead === false ? " · View source" : " · EPUB"}
        </span>
      </button>
    );
  }
  const featured = freeBooks[0];
  return {
    activeFilters,
    card,
    clear,
    current,
    draft,
    failures,
    featured,
    filtersOpen,
    genre,
    hasNext,
    language,
    loadMore,
    loading,
    loadingMore,
    mixed,
    online,
    openLibraryQuery,
    pending,
    query,
    recommendations,
    retry,
    select,
    setDraft,
    setGenre,
    setLanguage,
    setSort,
    setSource,
    showFilters,
    sort,
    source,
    submit,
    visible,
  };
}
