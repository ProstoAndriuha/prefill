import { useEffect, useMemo, useRef, useState } from "react";
import { BASE } from "../../base";
import { Icon } from "../../icons";
import {
  sources,
  sourceNames,
  searchCatalog,
  decodeBook,
  sameWork,
  CatalogError,
  type CatalogSource,
  type DiscoveryBook,
  type SearchOptions,
} from "./catalog";
import { freeBooks } from "./free-books";
import { BookCoverImage } from "./CoverArt";
import "./discover.css";

// A small, grid drawn shelf used in the empty library and featured shelf.
export function PixelReadingRoom() {
  return (
    <svg className="bkd-pixel-room" viewBox="0 0 112 84" shapeRendering="crispEdges" aria-hidden="true">
      <g fill="var(--color-hair)">
        <path d="M8 73h96v2H8zM14 77h84v2H14z" />
        <path d="M16 12h2v2h-2zM94 9h2v2h-2zM101 25h2v2h-2zM10 33h2v2h-2z" />
      </g>
      <path fill="var(--color-ink)" d="M22 8h68v2h2v60h-2v2H22v-2h-2V10h2z" />
      <path fill="var(--color-side)" d="M23 11h66v55H23z" />
      <path fill="var(--color-ink)" d="M23 36h66v3H23zM23 64h66v3H23z" />
      <path fill="var(--brand)" d="M27 16h8v20h-8zM46 14h9v22h-9zM68 18h8v18h-8z" />
      <path fill="var(--color-muted)" d="M37 19h7v17h-7zM57 18h8v18h-8zM78 14h7v22h-7z" />
      <path fill="var(--color-paper)" d="M29 19h4v2h-4zM48 18h5v2h-5zM70 21h4v2h-4zM39 22h3v2h-3zM80 17h3v2h-3z" />
      <path fill="var(--color-ink)" d="M27 44h16v2h3v15H27zM47 47h16v2h3v12H47zM69 42h14v19H69z" />
      <path fill="var(--brand)" d="M29 46h12v2h3v11H29zM49 49h12v2h3v8H49zM71 44h10v15H71z" />
      <path fill="var(--color-paper)" d="M31 49h8v2h-8zM51 52h8v2h-8zM73 47h6v2h-6z" />
      <path fill="var(--color-ink)" d="M16 68h80v3H16zM24 71h3v3h-3zM85 71h3v3h-3z" />
      <path fill="var(--brand)" d="M23 69h66v1H23z" />
      <path fill="var(--color-ink)" d="M7 14h2v3h3v2H9v3H7v-3H4v-2h3zM100 42h2v3h3v2h-3v3h-2v-3h-3v-2h3z" />
    </svg>
  );
}

// Cover requests use the same origin and are spaced per library. Lazy loading keeps
// a long result grid from opening many upstream requests at once.
const coverQueue = new Map<CatalogSource, Promise<void>>();
const lastCover = new Map<CatalogSource, number>();
// Reuse downloaded public artwork across the shelf, detail dialog and recommendations.
const coverCache = new Map<string, Blob>();
const missingCovers = new Map<string, number>();
let coverBytes = 0;
const MAX_COVER_BYTES = 16 * 1024 * 1024;
export function cachedCover(url: string) {
  const blob = coverCache.get(url);
  if (blob) {
    coverCache.delete(url);
    coverCache.set(url, blob);
  }
  return blob;
}
export function rememberCover(url: string, blob: Blob) {
  if (blob.size > 2 * 1024 * 1024) return;
  const old = coverCache.get(url);
  if (old) {
    coverBytes -= old.size;
    coverCache.delete(url);
  }
  coverCache.set(url, blob);
  coverBytes += blob.size;
  while (coverBytes > MAX_COVER_BYTES || coverCache.size > 256) {
    const key = coverCache.keys().next().value!;
    coverBytes -= coverCache.get(key)!.size;
    coverCache.delete(key);
  }
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function queueCover(source: CatalogSource, signal: AbortSignal, needed: () => boolean, action: () => Promise<void>) {
  const next = (coverQueue.get(source) || Promise.resolve()).then(async () => {
    if (signal.aborted || !needed()) return;
    const wait = Math.max(0, (lastCover.get(source) || 0) + 1100 - Date.now());
    if (wait) await sleep(wait);
    if (signal.aborted || !needed()) return;
    lastCover.set(source, Date.now());
    await action();
  });
  coverQueue.set(
    source,
    next.catch(() => {}),
  );
  return next;
}
function ProxyCover({ url, source, failed }: { url: string; source: CatalogSource; failed: () => void }) {
  const element = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = "";
    let observer: IntersectionObserver | undefined;
    const show = (blob: Blob) => {
      if (abort.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    };
    const load = async () => {
      const existing = cachedCover(url);
      if (existing) {
        show(existing);
        return;
      }
      if ((missingCovers.get(url) || 0) > Date.now()) {
        failed();
        return;
      }
      let retryDelay = 2500;
      for (let attempt = 0; attempt < 3 && !abort.signal.aborted; attempt++) {
        if (attempt) await sleep(retryDelay);
        if (abort.signal.aborted) return;
        try {
          await queueCover(
            source,
            abort.signal,
            () => !coverCache.has(url),
            async () => {
              const response = await fetch(url, {
                signal: abort.signal,
                credentials: "same-origin",
                headers: { "x-prefill-app": "drive" },
              });
              if (response.status >= 400 && response.status < 500 && response.status !== 429) {
                if (missingCovers.size >= 256) missingCovers.delete(missingCovers.keys().next().value!);
                missingCovers.set(url, Date.now() + 5 * 60 * 1000);
                throw Error("Missing cover");
              }
              if (!response.ok) {
                retryDelay = Math.max(
                  2500 * (attempt + 1),
                  Math.min(30000, (Number(response.headers.get("retry-after")) || 0) * 1000),
                );
                throw Error("Cover unavailable");
              }
              const blob = await response.blob();
              if (!blob.type.startsWith("image/") || blob.size > 2 * 1024 * 1024) throw Error("Invalid cover");
              rememberCover(url, blob);
            },
          );
          if (abort.signal.aborted) return;
          const blob = cachedCover(url);
          if (blob) {
            show(blob);
            return;
          }
        } catch {
          if (abort.signal.aborted) return;
          if (missingCovers.has(url)) break;
        }
      }
      if (!abort.signal.aborted) failed();
    };
    if (typeof IntersectionObserver === "undefined") void load();
    else {
      observer = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) {
            observer?.disconnect();
            void load();
          }
        },
        { rootMargin: "180px" },
      );
      if (element.current) observer.observe(element.current);
    }
    return () => {
      abort.abort();
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // The parent resets the component when the cover URL changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, source]);
  return (
    <div className="bkd-cover-fetch" ref={element}>
      {src && <img src={src} alt="" data-cover-art="edition" onError={failed} />}
    </div>
  );
}

// The illustrated image remains visible while a source cover is loading or unavailable.
export function EditionCover({ book }: { book: DiscoveryBook }) {
  const [failed, fail] = useState(false);
  const src = book.cover ? BASE + book.cover : "";
  useEffect(() => fail(false), [src, book.coverUrl]);
  return (
    <div className="bkd-cover" aria-hidden="true">
      <BookCoverImage title={book.title} author={book.author} category={book.category} src={src} />
      {!src && book.coverUrl && book.provider && !failed && (
        <ProxyCover key={book.coverUrl} url={book.coverUrl} source={book.provider} failed={() => fail(true)} />
      )}
    </div>
  );
}

const libraries = [
  { name: "Project Gutenberg", detail: "Public domain ebooks", url: "https://www.gutenberg.org/" },
  { name: "Standard Ebooks", detail: "Carefully formatted classics", url: "https://standardebooks.org/" },
  { name: "Open Library", detail: "Browse and borrow books", url: "https://openlibrary.org/" },
];
const genres = [
  "Adventure",
  "Drama",
  "Fantasy",
  "Gothic",
  "History",
  "Mystery",
  "Nature",
  "Philosophy",
  "Poetry",
  "Romance",
  "Science fiction",
];
const languages = [
  ["", "All languages"],
  ["en", "English"],
  ["fr", "French"],
  ["de", "German"],
  ["es", "Spanish"],
  ["it", "Italian"],
  ["pt", "Portuguese"],
  ["nl", "Dutch"],
  ["la", "Latin"],
  ["zh", "Chinese"],
];
type SourcePage = {
  books: DiscoveryBook[];
  next: number | null;
  status: "loading" | "ready" | "error";
  error?: string;
  retryAt?: number;
};
type Results = Partial<Record<CatalogSource, SourcePage>>;
type Interest = { id?: string; title?: string; author?: string };

function addUnique(target: DiscoveryBook[], book: DiscoveryBook) {
  const index = target.findIndex((other) => other.id === book.id || sameWork(other, book));
  if (index < 0) target.push(book);
  else if (target[index].canRead === false && book.canRead !== false) target[index] = book;
}

// Search terms only leave the browser on submission. Reading history stays here.
export function Discover({ select, interests = [] }: { select: (book: DiscoveryBook) => void; interests?: Interest[] }) {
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
  return (
    <div className="bkd">
      <div className="bkd-intro">
        <div>
          <p className="bkd-eyebrow">FREE LIBRARIES</p>
          <h1>Discover books</h1>
          <p>Search public catalogs and add available editions to your private library.</p>
        </div>
      </div>
      {featured && !draft && !genre && source === "all" && !language && sort === "popular" && (
        <section className="bkd-feature" aria-label="Featured edition">
          <div className="bkd-feature-copy">
            <span className="bkd-kicker">Featured edition</span>
            <h2>{featured.title}</h2>
            <p className="bkd-by">by {featured.author}</p>
            <p className="bkd-feature-desc">{featured.description}</p>
            <button className="bk-primary" onClick={() => select(featured)}>
              View edition <span aria-hidden>→</span>
            </button>
          </div>
          <div className="bkd-feature-art">
            <PixelReadingRoom />
          </div>
        </section>
      )}
      <section aria-labelledby="bkd-shelf-title">
        <div className="bkd-heading">
          <div>
            <p className="bkd-eyebrow">LIBRARY CATALOGS</p>
            <h2 id="bkd-shelf-title">Free ebooks</h2>
          </div>
        </div>
        <form className="bkd-search" onSubmit={submit}>
          <input
            type="search"
            aria-label="Search free ebooks"
            aria-describedby="bkd-search-help"
            placeholder="Title or author"
            value={draft}
            maxLength={160}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button className="bk-primary" type="submit" aria-label="Search libraries">
            <span className="bkd-search-full">Search libraries</span>
            <span className="bkd-search-short" aria-hidden>
              Search
            </span>
          </button>
        </form>
        <p id="bkd-search-help" className="bkd-help">
          Search is sent to the selected libraries when you choose Search libraries.
        </p>
        <button
          className="bkd-filter-toggle"
          type="button"
          aria-label="Catalog filters"
          aria-expanded={filtersOpen}
          aria-controls="bkd-catalog-filters"
          onClick={() => showFilters(!filtersOpen)}
        >
          Filters{activeFilters ? " · " + activeFilters + " active" : ""} {filtersOpen ? "▴" : "▾"}
        </button>
        <div id="bkd-catalog-filters" className="bkd-controls" data-expanded={filtersOpen}>
          <label>
            Source
            <select
              aria-label="Library source"
              value={source}
              onChange={(e) => setSource(e.target.value as CatalogSource | "all")}
            >
              <option value="all">All libraries</option>
              {sources.map((s) => (
                <option key={s} value={s}>
                  {sourceNames[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Genre
            <select aria-label="Genre" value={genre} onChange={(e) => setGenre(e.target.value)}>
              <option value="">All genres</option>
              {genres.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </label>
          <label>
            Language
            <select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {languages.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sort
            <select aria-label="Catalog sort" value={sort} onChange={(e) => setSort(e.target.value as "popular" | "new")}>
              <option value="popular">Popular</option>
              <option value="new">New arrivals</option>
            </select>
          </label>
          {(draft || source !== "all" || genre || language || sort !== "popular") && (
            <button type="button" onClick={clear}>
              Clear filters
            </button>
          )}
        </div>
        {genre && (source === "all" || source === "standard") && (
          <p className="bkd-help">Standard Ebooks matches genres by keyword.</p>
        )}
        {!online && (
          <p className="bkd-notice" role="status">
            You are offline. Browse the bundled editions or open downloaded books in your library.
          </p>
        )}
        {source === "openlibrary" && (!query || query !== openLibraryQuery) && (
          <p className="bkd-notice" role="status">
            Enter a title or author and choose Search libraries to explore Open Library.
          </p>
        )}
        {pending && (
          <p className="bkd-notice" role="status">
            Choose Search libraries to see matching catalog results.
          </p>
        )}
        {loading && (
          <p className="bkd-notice" role="status">
            Searching libraries…
          </p>
        )}
        {!pending &&
          online &&
          failures.map((s) => (
            <div className="bkd-notice" role="status" key={s}>
              <span>
                {sourceNames[s]} · {current[s]?.error}
              </span>
              <button onClick={() => retry((n) => n + 1)}>Retry</button>
            </div>
          ))}
        {!!recommendations.length && (
          <section className="bkd-recommend" aria-labelledby="bkd-recommend-title">
            <p className="bkd-eyebrow">BASED ON YOUR LIBRARY</p>
            <h3 id="bkd-recommend-title">Picked for you</h3>
            <div className="bkd-grid">{recommendations.map(card)}</div>
          </section>
        )}
        {mixed.length ? (
          <>
            <div className="bkd-grid">{mixed.slice(0, visible).map(card)}</div>
            {!pending && online && (visible < mixed.length || hasNext) && (
              <div className="bkd-more">
                <button onClick={() => void loadMore()} disabled={loadingMore || loading}>
                  {loadingMore ? "Loading…" : "Load more books"}
                </button>
              </div>
            )}
          </>
        ) : (
          !loading && (
            <div className="bkd-no-results">
              <h3>No matching books</h3>
              <p>Try another title, author, or filter.</p>
              {!(draft || source !== "all" || genre || language || sort !== "popular") && (
                <button onClick={clear}>Clear filters</button>
              )}
            </div>
          )
        )}
      </section>
      <section className="bkd-libraries" aria-labelledby="bkd-libraries-title">
        <p className="bkd-eyebrow">EXPLORE FURTHER</p>
        <h2 id="bkd-libraries-title">Library websites</h2>
        <p>Some editions require borrowing or are available only on the source website. Links open in a new tab.</p>
        {draft.trim() && (
          <div className="bkd-search-external">
            <div className="bkd-links">
              <a
                href={"https://www.gutenberg.org/ebooks/search/?query=" + encodeURIComponent(draft.trim())}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>
                  <strong>Search Project Gutenberg</strong>
                  <small>Public domain ebooks</small>
                </span>
                <span aria-hidden>↗</span>
              </a>
              <a
                href={"https://openlibrary.org/search?q=" + encodeURIComponent(draft.trim())}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>
                  <strong>Search Open Library</strong>
                  <small>Find editions and borrowing options</small>
                </span>
                <span aria-hidden>↗</span>
              </a>
            </div>
          </div>
        )}
        <div className="bkd-links">
          {libraries.map((l) => (
            <a href={l.url} target="_blank" rel="noopener noreferrer" key={l.name}>
              <span className="bkd-link-icon" aria-hidden>
                <Icon name="file" />
              </span>
              <span>
                <strong>{l.name}</strong>
                <small>{l.detail}</small>
              </span>
              <span aria-hidden>↗</span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
