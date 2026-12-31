import { MotionSetting } from "../../../../../../prefill-web/src/shared/MotionSetting";
import { bookCoverMotion, pulseReadingElement } from "../../reading-motion";
import { ChevronDown } from "../../../../../../prefill-web/src/shared/ChevronDown";
import "../../reading-motion.css";
import { burstOn } from "../../celebrate";
import { SuiteWordmark } from "../../../../../../prefill-web/src/SuiteWordmark";
import { ApiError } from "../../api";
import { Sash } from "../../Sash";
import { Icon } from "../../icons";
import { lazy, Suspense, useEffect, useRef, useState, useReducer, type ReactNode } from "react";
import { AppRail, AppMenuButton } from "../../AppRail";
import type { ShellProps } from "../../App";
import { handOffTo } from "../../cross";
import { setTheme, THEMES, useTheme, type ThemeId } from "../../theme";
import { upload, write, type Item } from "../storage";
import { Library } from "./library";
import { Discover, EditionCover, LibraryIllustration, cachedCover, rememberCover } from "./Discover";
import { BookCoverImage } from "./CoverArt";
import { freeBooks } from "./free-books";
import { sameWork, type DiscoveryBook } from "./catalog";
import { BASE } from "../../base";
import {
  title,
  tags,
  progress,
  format,
  bookKey,
  initial,
  isSameView,
  viewKey,
  type BooksView,
  type BuiltinView,
  type Reading,
} from "./model";
import {
  describeBookStatus,
  filterLibraryBooks,
  pickContinueReading,
  type BookFormatFilter,
} from "./library-filter";
import { Notebook } from "./Notebook";
import "./books.css";
import "./library-polish.css";
const Reader = lazy(() => import("./Reader"));
const route = () => location.pathname.split("/books/read/")[1] || "";
function ShelfGlyph({ name }: { name: "library" | "reading" | "finished" | "notebook" | "discover" | "collection" | "settings" | "search" }) {
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === "library" && <><rect x="3.5" y="4.5" width="4" height="15" rx="1" /><rect x="9.5" y="4.5" width="4" height="15" rx="1" /><path d="m15 6 3.8-.8 3 14.5-3.8.8z" /></>}
      {name === "reading" && <><path d="M12 6.5c-2.4-2-5.5-2.8-9-2v13c3.5-.8 6.6 0 9 2 2.4-2 5.5-2.8 9-2v-13c-3.5-.8-6.6 0-9 2z" /><path d="M12 6.5v13" /></>}
      {name === "finished" && <><circle cx="12" cy="12" r="8.5" /><path d="m8 12 2.7 2.7 5.5-5.5" /></>}
      {name === "notebook" && <><rect x="5" y="3.5" width="14" height="17" rx="2" /><path d="M8.5 8h7M8.5 12h7M8.5 16h4" /></>}
      {name === "discover" && <><circle cx="12" cy="12" r="8.5" /><path d="m15.8 8.2-2.1 5.5-5.5 2.1 2.1-5.5z" /></>}
      {name === "collection" && <path d="M3.5 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />}
      {name === "settings" && <><path d="m9.5 4 .7-1h3.6l.7 2 1.8 1.1 2.1-.4 1.8 3.1-1.4 1.6v2.2l1.4 1.6-1.8 3.1-2.1-.4-1.8 1.1-.7 2h-3.6l-.7-2-1.8-1.1-2.1.4-1.8-3.1 1.4-1.6v-2.2L3.8 8.8l1.8-3.1 2.1.4z" /><circle cx="12" cy="11.5" r="3" /></>}
      {name === "search" && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 4.5 4.5" /></>}
    </svg>
  );
}
// Preserve Unicode titles while keeping the encrypted Drive filename bounded.
function safeBookFilename(title: string) {
  const encoder = new TextEncoder();
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim();
  let name = "";
  for (const char of clean) {
    if (encoder.encode(name + char).length > 180) break;
    name += char;
  }
  return (name.trim() || "Book") + ".epub";
}
function Dialog({ name, close, children }: { name: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={"bk-dialog " + (name === "Book details" ? "bk-book-dialog" : name === "Free edition" ? "bk-edition-dialog" : "")}
      onCancel={close}
      aria-label={name}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section>
        <header>
          <h2>{name}</h2>
          <button aria-label="Close" onClick={close}>
            ×
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}
function Cover({ item, b }: { item: Item; b: Reading }) {
  const name = title(item, b);
  const catalogBook = freeBooks.find((book) => book.id === b.catalogId);
  const cover = b.cover || (catalogBook?.cover ? BASE + catalogBook.cover : "");
  return (
    <div className="bk-cover" data-book-cover={bookKey(item)}>
      <BookCoverImage title={name} author={b.author} category={catalogBook?.category} src={cover} />
    </div>
  );
}
export default function Books({ me, onOpenSecurity, onLogout, onUsage }: ShellProps) {
  const [sidebar, resize] = useState(228),
    start = useRef(228);
  const adjust = (n: number) => resize(Math.max(174, Math.min(388, n)));
  const [, refresh] = useReducer((n) => n + 1, 0);
  const [lib] = useState(() => new Library(me, refresh, onUsage));
  const [file, setFile] = useState(route),
    [panel, setPanel] = useState(""),
    [view, setView] = useState<BooksView>({ kind: "builtin", name: "Library" }),
    [query, search] = useState(""),
    [bookFormat, setBookFormat] = useState<BookFormatFilter>(""),
    [sort, order] = useState("Recent"),
    [list, toggle] = useState(() => localStorage.getItem("books-layout") === "list");
  const uploadController = useRef<AbortController | null>(null);
  const prepareController = useRef<AbortController | null>(null);
  const [duplicate, decide] = useState<{ name: string; resolve: (decision: "existing" | "both" | "cancel") => void }>();
  const [retry, setRetry] = useState<File[]>([]);
  const [retryOptions, setRetryOptions] = useState<{ edition: DiscoveryBook; read: boolean; cover?: string }>();
  const [edition, setEdition] = useState<DiscoveryBook>();
  const [editionError, setEditionError] = useState("");
  const [error, fail] = useState(""),
    [busy, status] = useState(""),
    [folder, destination] = useState("auto"),
    [selected, pick] = useState<Item>(),
    [filter, find] = useState("");
  const input = useRef<HTMLInputElement>(null),
    started = useRef(false),
    stop = useRef(false),
    theme = useTheme();
  const close = () => {
    setPanel("");
    find("");
  };
  function run(action: () => Promise<unknown>) {
    fail("");
    void action()
      .catch((e) => fail(e.message || "Try again"))
      .finally(() => status(""));
  }
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      run(() => lib.load());
    }
    const pop = () => setFile(route()),
      flush = () => void lib.flush().catch(() => {});
    const leave = (e: BeforeUnloadEvent) => {
      if (lib.dirty.size) {
        e.preventDefault();
        flush();
      }
    };
    window.addEventListener("popstate", pop);
    const reconnect = () =>
      void lib
        .flush()
        .then(() => lib.refresh(route()))
        .catch(() => {});
    window.addEventListener("online", reconnect);
    window.addEventListener("beforeunload", leave);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("popstate", pop);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("beforeunload", leave);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [lib]);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void lib.refresh(file).catch(() => {});
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [lib, file]);
  const files = lib.items.filter((i) => format(i)),
    folders = lib.items.filter((i) => i.source === "drive" && i.data.type === "folder");
  const current = files.find((i) => bookKey(i) === file);
  const data = (i: Item) => lib.books.get(bookKey(i)) ?? initial(bookKey(i));
  useEffect(() => {
    if (current) lib.update(file, { hidden: false, opened: Date.now() });
  }, [file, current, lib]);
  function open(i?: Item, mark = "") {
    const cover = i ? document.querySelector<HTMLElement>('[data-book-cover="' + CSS.escape(bookKey(i)) + '"]') : null;
    if (i || file) bookCoverMotion(i ? title(i, data(i)) : current ? title(current, data(current)) : "Book", !i, cover);
    lib.remote = undefined;
    const k = i ? bookKey(i) : "";
    history.pushState(null, "", k ? "/books/read/" + k + (mark ? "#" + mark : "") : "/books/");
    setFile(k);
    close();
    fail("");
  }
  const isBuiltin = (name: BuiltinView) => view.kind === "builtin" && view.name === name;
  const members = files.filter((i) => lib.books.has(bookKey(i)) && !data(i).hidden);
  const shelves = [...new Set(members.flatMap((i) => tags(data(i).collections)))];
  const shown = filterLibraryBooks(members, data, { query, view, bookFormat, sort });
  const recent = pickContinueReading(shown, data, { view, query, sort });
  const remainingBooks = shown.filter((i) => i !== recent);
  async function receive(batch: File[], options?: { edition: DiscoveryBook; read: boolean; cover?: string }) {
    close();
    stop.current = false;
    const controller = new AbortController();
    uploadController.current = controller;
    let parent = folder;
    const failures: string[] = [],
      again: File[] = [];
    setRetry([]);
    for (const f of batch) {
      if (stop.current) break;
      if (!/\.(epub|pdf)$/i.test(f.name)) {
        failures.push(f.name + " isn’t a PDF or EPUB.");
        continue;
      }
      const same = lib.items.find((i) => i.data.name === f.name && i.data.size === f.size);
      if (same) {
        const action = await new Promise<"existing" | "both" | "cancel">((resolve) => decide({ name: f.name, resolve }));
        decide(undefined);
        if (action === "cancel") break;
        if (action === "existing") {
          lib.update(bookKey(same), {
            hidden: false,
            ...(options ? { catalogId: options.edition.id, ...(options.cover ? { cover: options.cover } : {}) } : {}),
          });
          if (batch.length === 1 && options?.read !== false) open(same);
          continue;
        }
      }
      try {
        if (parent === "auto") {
          let dir = folders.find((i) => i.data.name === "Books" && !i.data.parent);
          if (!dir) {
            dir = {
              source: "drive",
              id: crypto.randomUUID(),
              version: 0,
              data: { type: "folder", name: "Books", created: Date.now() },
            };
            dir.version = (await write(dir)).version;
            lib.items.push(dir);
          }
          parent = dir.id;
        }
        status("Uploading " + f.name);
        const item = await upload(f, parent, me.user.id, status, controller.signal);
        lib.items.push(item);
        lib.update(bookKey(item), {
          hidden: false,
          ...(options
            ? {
                catalogId: options.edition.id,
                title: options.edition.title,
                author: options.edition.author,
                cover: options.cover,
              }
            : {}),
        });
        if (batch.length === 1 && options?.read !== false) open(item);
        else requestAnimationFrame(() => requestAnimationFrame(() =>
          pulseReadingElement('[data-book-cover="' + CSS.escape(bookKey(item)) + '"]', "duplicate")));
      } catch (e) {
        if (controller.signal.aborted) {
          failures.push("Upload canceled.");
          break;
        }
        again.push(f);
        failures.push(
          f.name +
            " · " +
            (e instanceof ApiError && e.status === 413 ? "Not enough storage. Free up space and retry." : (e as Error).message),
        );
      }
    }
    setView({ kind: "builtin", name: "Library" });
    search("");
    setRetry(again);
    setRetryOptions(again.length ? options : undefined);
    fail(failures.join(" "));
  }
  const savedEdition = edition && files.find((i) => data(i).catalogId === edition.id);
  const similarEdition =
    edition &&
    !savedEdition &&
    files.find((i) => {
      const b = data(i);
      return sameWork({ title: title(i, b), author: b.author || "" }, edition);
    });
  async function acquire(book: DiscoveryBook, read: boolean) {
    if (busy) return;
    setEditionError("");
    status("Preparing edition…");
    const controller = new AbortController();
    prepareController.current = controller;
    try {
      const response = await fetch(book.provider ? book.file : BASE + book.file, {
        signal: controller.signal,
        credentials: "same-origin",
        headers: { "x-prefill-app": "drive" },
      });
      if (response.status === 429) throw Error("The library is busy. Please try again later.");
      if (!response.ok) throw Error("This edition could not be loaded. Try again when connected.");
      const blob = await response.blob();
      const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (signature[0] !== 0x50 || signature[1] !== 0x4b) throw Error("This edition is unavailable. Try again later.");
      const file = new File([blob], safeBookFilename(book.title), { type: "application/epub+zip" });
      // Keep a small copy of the cover with the encrypted reading record for offline shelves.
      let cover: string | undefined;
      const coverPath = book.coverUrl || (book.cover ? BASE + book.cover : "");
      if (coverPath) {
        const coverController = new AbortController();
        const abortCover = () => coverController.abort();
        controller.signal.addEventListener("abort", abortCover, { once: true });
        const coverTimeout = window.setTimeout(abortCover, 2500);
        try {
          let image = cachedCover(coverPath);
          if (!image) {
            const imageResponse = await fetch(coverPath, {
              signal: coverController.signal,
              credentials: "same-origin",
              headers: { "x-prefill-app": "drive" },
            });
            if (imageResponse.ok) {
              image = await imageResponse.blob();
              if (image.type.startsWith("image/")) rememberCover(coverPath, image);
            }
          }
          if (image) {
            const bitmap = await createImageBitmap(image);
            const canvas = document.createElement("canvas");
            canvas.width = 240;
            canvas.height = Math.round((bitmap.height * 240) / bitmap.width);
            canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close();
            cover = canvas.toDataURL("image/jpeg", 0.8);
          }
        } catch {
          /* A missing cover does not prevent reading. */
        } finally {
          window.clearTimeout(coverTimeout);
          controller.signal.removeEventListener("abort", abortCover);
        }
      }
      controller.signal.throwIfAborted();
      setEdition(undefined);
      await receive([file], { edition: book, read, cover });
    } catch (error) {
      if (!controller.signal.aborted)
        setEditionError(error instanceof Error ? error.message : "This edition could not be loaded. Try again.");
    } finally {
      if (prepareController.current === controller) prepareController.current = null;
      status("");
    }
  }
  function details(item: Item) {
    pick(item);
    setPanel("Book details");
  }
  const navButton = (target: BooksView, icon: Parameters<typeof ShelfGlyph>[0]["name"]) => (
    <button
      key={viewKey(target)}
      className="suite-nav-item"
      aria-current={isSameView(target, view) ? "page" : undefined}
      onClick={() => {
        setView(target);
        search("");
        close();
      }}
    >
      <ShelfGlyph name={icon} />
      {target.name}
    </button>
  );
  const nav = (
    <nav className="bk-nav" aria-label="Books">
      <div className="bk-nav-group">
        <p>Your library</p>
        {navButton({ kind: "builtin", name: "Library" }, "library")}
        {navButton({ kind: "builtin", name: "Reading" }, "reading")}
        {navButton({ kind: "builtin", name: "Finished" }, "finished")}
        {navButton({ kind: "builtin", name: "Notebook" }, "notebook")}
      </div>
      <div className="bk-nav-group">
        <p>Explore</p>
        {navButton({ kind: "builtin", name: "Discover" }, "discover")}
      </div>
      {!!shelves.length && (
        <div className="bk-nav-group">
          <p>Collections</p>
          {shelves.map((s) => navButton({ kind: "collection", name: s }, "collection"))}
        </div>
      )}
      <div className="bk-nav-group bk-nav-settings">
        <button className="suite-nav-item" onClick={() => setPanel("Settings")}>
          <ShelfGlyph name="settings" />
          Settings
        </button>
      </div>
    </nav>
  );
  const [online, connect] = useState(navigator.onLine);
  useEffect(() => {
    const change = () => connect(navigator.onLine);
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, []);
  const sync = (
    <span className="bk-sync" role="status">
      {lib.error ? (
        <button onClick={() => run(() => lib.flush())}>{lib.error} Retry</button>
      ) : lib.dirty.size ? (
        "Saving…"
      ) : !online ? (
        "Offline"
      ) : (
        ""
      )}
    </span>
  );
  const card = (i: Item, hero = false) => {
    const b = data(i);
    const status = describeBookStatus(i, b, lib.downloads, bookKey(i));
    return (
      <article key={bookKey(i)} className={hero ? "bk-hero" : "bk-card"}>
        <button className="bk-open" onClick={() => open(i)}>
          <Cover item={i} b={b} />
          <div>
            <h3>{title(i, b)}</h3>
            {b.author && <p>{b.author}</p>}
            <small className="bk-meta">
              <span>{status.statusLabel}</span>
              {status.downloaded && (
                <span className="bk-downloaded" aria-label="Downloaded on this device">
                  Downloaded
                </span>
              )}
            </small>
            {!!b.total && <progress value={progress(b)} max="100" />}
            {hero && <span className="bk-resume">Resume</span>}
          </div>
        </button>
        <button className="bk-more" aria-label={"Options for " + title(i, b)} onClick={() => details(i)}>
          <Icon name="more" />
        </button>
      </article>
    );
  };
  return (
    <div className={"bk " + (current ? "" : "app-rail-offset")}>
      {!current && (
        <AppRail
          current="books"
          beforeSwitch={() => lib.flush()}
          onAccount={() =>
            run(async () => {
              await lib.flush();
              onOpenSecurity();
            })
          }
          accountInitial={me.user.email[0]}
          accountLabel={me.user.email}
          onSettings={() => setPanel("Settings")}
          onSearch={() => {
            if (isBuiltin("Discover")) document.querySelector<HTMLInputElement>('[aria-label="Search free ebooks"]')?.focus();
            else input.current?.focus();
          }}
        />
      )}
      {error && (
        <div role="alert" className="bk-alert">
          {error}
          {error.includes("Not enough storage.") && <button onClick={() => onOpenSecurity("plan")}>Manage storage</button>}
          {!!retry.length && <button onClick={() => run(() => receive(retry, retryOptions))}>Retry uploads</button>}
          <button
            onClick={() => {
              setRetry([]);
              fail("");
            }}
          >
            Dismiss
          </button>
        </div>
      )}
      {!lib.ready ? (
        <p className="bk-center">
          Opening library… <button onClick={() => location.reload()}>Reload</button>
        </p>
      ) : current ? (
        <Suspense fallback={<p className="bk-center">Opening book…</p>}>
          <Reader key={file} item={current} lib={lib} book={data(current)} back={() => open()} sync={sync} />
        </Suspense>
      ) : (
        <>
          <header className="bk-head">
            <AppMenuButton />
            <button className="bk-mobile" aria-label="Browse library" onClick={() => setPanel("Books")}>
              <Icon name="sidebar" />
            </button>
            <SuiteWordmark product="Books" />
            {sync}
            <button className="bk-primary bk-head-add" aria-label="Add book" disabled={!online || !!busy} onClick={() => setPanel("Add book")}>
              <span aria-hidden="true">＋</span> <span className="bk-add-label">Add book</span>
            </button>
          </header>
          <div className="bk-work">
            <aside style={{ width: sidebar }}>{nav}</aside>
            <Sash
              vertical
              label="Library sidebar"
              value={(sidebar - 174) / 2.14}
              onStart={() => (start.current = sidebar)}
              onMove={(delta) => adjust(start.current + delta)}
              onEnd={() => {}}
              onReset={() => resize(228)}
              onNudge={(d) => adjust(sidebar + d)}
            />
            <main
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                run(() => receive(Array.from(e.dataTransfer.files)));
              }}
            >
              {file && (
                <p>
                  Book unavailable. Check Drive or Trash. <button onClick={() => open()}>Return to library</button>
                </p>
              )}
              {busy && (
                <p role="status">
                  {busy}{" "}
                  <button
                    onClick={() => {
                      stop.current = true;
                      uploadController.current?.abort();
                    }}
                  >
                    Cancel upload
                  </button>
                </p>
              )}
              {!isBuiltin("Discover") && (
                <div className="bk-toolbar">
                  <h1>{view.name}</h1>
                  {!isBuiltin("Notebook") && !!members.length && (
                    <>
                      <label className="bk-search">
                        <ShelfGlyph name="search" />
                        <input
                          ref={input}
                          type="search"
                          aria-label="Search books"
                          placeholder="Search books"
                          value={query}
                          onChange={(e) => search(e.target.value)}
                        />
                      </label>
                      <span className="reading-select"><select
                        aria-label="Format"
                        value={bookFormat}
                        onChange={(e) => setBookFormat(e.target.value as BookFormatFilter)}
                      >
                        <option value="">All formats</option>
                        <option value="PDF">PDF</option>
                        <option value="EPUB">EPUB</option>
                      </select><ChevronDown /></span>
                      <span className="reading-select"><select aria-label="Sort by" value={sort} onChange={(e) => order(e.target.value)}>
                        {["Recent", "Title", "Author", "Reading progress"].map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select><ChevronDown /></span>
                      <button
                        aria-label={list ? "Grid view" : "List view"}
                        onClick={() => {
                          localStorage.setItem("books-layout", list ? "grid" : "list");
                          toggle(!list);
                        }}
                      >
                        <Icon name={list ? "grid" : "lines"} />
                      </button>
                    </>
                  )}
                </div>
              )}
              {isBuiltin("Discover") ? (
                <Discover
                  interests={members
                    .filter((i) => data(i).opened)
                    .map((i) => ({ id: data(i).catalogId, title: title(i, data(i)), author: data(i).author }))}
                  select={(book) => {
                    setEditionError("");
                    setEdition(book);
                  }}
                />
              ) : isBuiltin("Notebook") ? (
                <Notebook items={members} lib={lib} jump={open} />
              ) : !members.length ? (
                <section className="bk-empty">
                  <LibraryIllustration />
                  <h2>Your reading library</h2>
                  <p>Read PDFs and EPUBs, highlight passages and keep notes alongside your books.</p>
                  <div className="bk-empty-actions">
                    <button className="bk-primary" disabled={!online || !!busy} onClick={() => setPanel("Add book")}>
                      Choose from Drive
                    </button>
                    <button onClick={() => setView({ kind: "builtin", name: "Discover" })}>Explore free books</button>
                    <label className="bk-upload">
                      Upload PDF or EPUB
                      <input
                        type="file"
                        hidden
                        multiple
                        accept=".pdf,.epub"
                        onChange={(e) => run(() => receive(Array.from(e.target.files ?? [])))}
                      />
                    </label>
                  </div>
                </section>
              ) : !shown.length ? (
                <section className="bk-no-books">
                  <h2>{query || bookFormat ? "No matching books" : "No books here yet"}</h2>
                  <p>
                    {query && bookFormat
                      ? `No ${bookFormat} books match your search.`
                      : bookFormat
                        ? `No ${bookFormat} books in this list.`
                        : query
                          ? "Try another title or author."
                          : "Books will appear here when you add them to this list."}
                  </p>
                  {(bookFormat || query) && (
                    <div className="bk-line">
                      {bookFormat && (
                        <button type="button" onClick={() => setBookFormat("")}>
                          Clear format filter
                        </button>
                      )}
                      {query && (
                        <button type="button" onClick={() => search("")}>
                          Clear search
                        </button>
                      )}
                    </div>
                  )}
                </section>
              ) : (
                <>
                  {recent && (
                    <section className="bk-continue" aria-label="Continue reading">
                      <h2 className="bk-section-title">Continue reading</h2>
                      {card(recent, true)}
                    </section>
                  )}
                  {!!remainingBooks.length && (
                    <section aria-label={isBuiltin("Library") ? (recent ? "More books" : "All books") : view.name}>
                      {isBuiltin("Library") && (
                        <div className="bk-section-heading">
                          <h2 className="bk-section-title">{recent ? "More books" : "All books"}</h2>
                          <small>{remainingBooks.length} {remainingBooks.length === 1 ? "book" : "books"}</small>
                        </div>
                      )}
                      <div className={list ? "bk-list" : "bk-grid"}>{remainingBooks.map((i) => card(i))}</div>
                    </section>
                  )}
                </>
              )}
            </main>
          </div>
          <nav className="bk-library-tabs" aria-label="Books shortcuts">
            {([
              ["Library", "library"],
              ["Reading", "reading"],
              ["Notebook", "notebook"],
              ["Discover", "discover"],
            ] as const).map(([name, icon]) => (
              <button
                key={name}
                type="button"
                aria-current={isSameView({ kind: "builtin", name }, view) ? "page" : undefined}
                onClick={() => { setView({ kind: "builtin", name }); search(""); close(); }}
              >
                <ShelfGlyph name={icon} />
                {name}
              </button>
            ))}
          </nav>
        </>
      )}
      {edition && (
        <Dialog
          name="Free edition"
          close={() => {
            prepareController.current?.abort();
            setEdition(undefined);
          }}
        >
          <div className="bkd-detail">
            <EditionCover book={edition} />
            <div>
              <p className="bkd-eyebrow">{edition.category} · EPUB</p>
              <h2>{edition.title}</h2>
              <p>by {edition.author}</p>
            </div>
          </div>
          {edition.description && <p>{edition.description}</p>}
          <p className="bkd-license">
            {edition.license}{" "}
            {edition.sourceUrl && (
              <a className="bkd-detail-link" href={edition.sourceUrl} target="_blank" rel="noopener noreferrer">
                {edition.sourceName} ↗
              </a>
            )}
          </p>
          {edition.canRead === false && (
            <p className="bkd-notice">
              This edition is available through its source website. Borrowing and access terms may apply.
            </p>
          )}
          {editionError && <p role="alert">{editionError}</p>}
          {busy && <p role="status">{busy}</p>}
          {similarEdition && (
            <p className="bkd-notice">
              A book with the same title and author is in your library. This may be a different edition.
              <button
                disabled={!online && !lib.downloads.has(bookKey(similarEdition))}
                onClick={() => {
                  open(similarEdition);
                  setEdition(undefined);
                }}
              >
                Read similar saved book
              </button>
            </p>
          )}
          <div className="bkd-detail-actions">
            {savedEdition ? (
              <button
                className="bk-primary"
                disabled={!online && !lib.downloads.has(bookKey(savedEdition))}
                onClick={() => {
                  open(savedEdition);
                  setEdition(undefined);
                }}
              >
                Read saved copy
              </button>
            ) : edition.canRead === false ? (
              edition.sourceUrl && (
                <a className="bk-primary" href={edition.sourceUrl} target="_blank" rel="noopener noreferrer">
                  {edition.provider === "openlibrary" ? "View or borrow at Open Library" : "View at " + edition.sourceName} ↗
                </a>
              )
            ) : (
              <>
                <button className="bk-primary" disabled={!online || !!busy} onClick={() => void acquire(edition, true)}>
                  Read now
                </button>
                <button disabled={!online || !!busy} onClick={() => void acquire(edition, false)}>
                  Add to library
                </button>
              </>
            )}
          </div>
          {!online && !savedEdition && edition.canRead !== false && <small>Connect to add this edition.</small>}
          {!online && savedEdition && !lib.downloads.has(bookKey(savedEdition)) && (
            <small>Connect to read this saved copy, or download it for offline reading.</small>
          )}
        </Dialog>
      )}
      {duplicate && (
        <Dialog name="Already in Drive" close={() => duplicate.resolve("cancel")}>
          <p>A file called {duplicate.name} has the same size. Keep both if these are different editions.</p>
          <button className="bk-primary" onClick={() => duplicate.resolve("existing")}>
            Open existing
          </button>
          <button onClick={() => duplicate.resolve("both")}>Keep both</button>
        </Dialog>
      )}
      {panel && (
        <Dialog name={panel} close={close}>
          {error && <p role="alert">{error}</p>}
          {panel === "Books" && nav}
          {panel === "Add book" && (
            <>
              <label>
                Upload to
                <span className="reading-select"><select value={folder} onChange={(e) => destination(e.target.value)}>
                  <option value="auto">Drive / Books</option>
                  <option value="">My files</option>
                  {folders.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.data.name}
                    </option>
                  ))}
                </select><ChevronDown /></span>
              </label>
              <label className="bk-upload">
                ↑ Upload PDF or EPUB
                <input
                  type="file"
                  multiple
                  hidden
                  accept=".pdf,.epub"
                  onChange={(e) => run(() => receive(Array.from(e.target.files ?? [])))}
                />
              </label>
              <h3>Choose from Drive</h3>
              <input
                type="search"
                placeholder="Search files"
                aria-label="Search Drive files"
                value={filter}
                onChange={(e) => find(e.target.value)}
              />
              {files
                .filter((i) => i.data.name.toLowerCase().includes(filter.toLowerCase()))
                .map((i) => (
                  <button key={bookKey(i)} onClick={() => open(i)}>
                    {i.data.name} <small>· {i.source}</small>
                  </button>
                ))}
              {!files.length && <p>No PDFs or EPUBs in Drive yet.</p>}
            </>
          )}
          {panel === "Settings" && (
            <>
              <MotionSetting />
              <label>
                Theme
                <span className="reading-select"><select value={theme} onChange={(e) => setTheme(e.target.value as ThemeId)}>
                  {THEMES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select><ChevronDown /></span>
              </label>
              <button
                onClick={() =>
                  run(async () => {
                    await lib.flush();
                    onOpenSecurity();
                  })
                }
              >
                Account and storage
              </button>
              <button
                onClick={() =>
                  run(async () => {
                    await lib.flush();
                    onLogout();
                  })
                }
              >
                Sign out
              </button>
            </>
          )}
          {panel === "Book details" && selected && (
            <>
              <div className="bk-detail-identity">
                <Cover item={selected} b={data(selected)} />
                <div>
                  <small>{format(selected)}</small>
                  <h3>{title(selected, data(selected))}</h3>
                  {data(selected).author && <p>{data(selected).author}</p>}
                  <button className="bk-primary" onClick={() => open(selected)}>Read book</button>
                </div>
              </div>
              <div className="bk-detail-fields">
                <h3>Book information</h3>
                {(["title", "author", "collections"] as const).map((k) => (
                  <label key={k}>
                    {k === "collections" ? "Collections (comma separated)" : k === "title" ? "Title" : "Author"}
                    <input
                      value={data(selected)[k] ?? ""}
                      onChange={(e) => lib.update(bookKey(selected), { [k]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              <div className="bk-detail-actions">
                <h3>Reading options</h3>
                <button
                onClick={() => {
                  if (!data(selected).finished) burstOn(document.querySelector(".bk-detail-identity"), { count: 28, distance: 75 });
                  lib.update(bookKey(selected), { finished: !data(selected).finished });
                  close();
                }}
              >
                {data(selected).finished ? "Mark unfinished" : "Mark finished"}
              </button>
              <small>Use your password to unlock downloaded books on this device.</small>
              <button
                onClick={() =>
                  run(async () => {
                    await lib.cache(selected);
                    close();
                  })
                }
              >
                {lib.downloads.has(bookKey(selected)) ? "Remove download" : "Download to device"}
              </button>
              <button
                onClick={() =>
                  run(async () => {
                    await lib.flush();
                    await handOffTo("drive", "/drive/#" + selected.id);
                  })
                }
              >
                Show in Drive
              </button>
              <button
                onClick={() => {
                  lib.update(bookKey(selected), { hidden: true });
                  close();
                }}
              >
                Remove from library
              </button>
              <button
                className="bk-danger"
                onClick={() => {
                  if (confirm("Clear all notes, bookmarks and progress for this book?")) {
                    lib.update(bookKey(selected), {
                      ...initial(bookKey(selected)),
                      finished: false,
                      marks: data(selected).marks.map((m) => ({
                        id: m.id,
                        updated: Date.now(),
                        kind: "deleted",
                        page: 0,
                        color: "",
                        deleted: true,
                      })),
                    });
                    close();
                  }
                }}
              >
                Clear reading data
              </button>
              </div>
              <button className="bk-primary bk-detail-done" onClick={close}>
                Done
              </button>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
