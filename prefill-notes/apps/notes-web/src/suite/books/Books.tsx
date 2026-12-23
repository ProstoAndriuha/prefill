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
import { Discover, EditionCover, PixelReadingRoom, cachedCover, rememberCover } from "./Discover";
import { BookCoverImage } from "./CoverArt";
import { freeBooks } from "./free-books";
import { sameWork, type DiscoveryBook } from "./catalog";
import { BASE } from "../../base";
import { title, tags, progress, format, bookKey, initial, type Reading } from "./model";
import { Notebook } from "./Notebook";
import "./books.css";
const Reader = lazy(() => import("./Reader"));
const route = () => location.pathname.split("/books/read/")[1] || "";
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
      className="bk-dialog"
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
    <div className="bk-cover">
      <BookCoverImage title={name} author={b.author} category={catalogBook?.category} src={cover} />
    </div>
  );
}
export default function Books({ me, onOpenSecurity, onLogout, onUsage }: ShellProps) {
  const [sidebar, resize] = useState(216),
    start = useRef(216);
  const adjust = (n: number) => resize(Math.max(174, Math.min(388, n)));
  const [, refresh] = useReducer((n) => n + 1, 0);
  const [lib] = useState(() => new Library(me, refresh, onUsage));
  const [file, setFile] = useState(route),
    [panel, setPanel] = useState(""),
    [view, setView] = useState("Library"),
    [query, search] = useState(""),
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
    lib.remote = undefined;
    const k = i ? bookKey(i) : "";
    history.pushState(null, "", k ? "/books/read/" + k + (mark ? "#" + mark : "") : "/books/");
    setFile(k);
    close();
    fail("");
  }
  const members = files.filter((i) => lib.books.has(bookKey(i)) && !data(i).hidden);
  const shelves = [...new Set(members.flatMap((i) => tags(data(i).collections)))];
  const shown = members
    .filter((i) => {
      const b = data(i);
      return (
        [i.data.name, title(i, b), b.author].join(" ").toLowerCase().includes(query.toLowerCase()) &&
        (view === "Library" ||
          (view === "Reading" && b.opened && !b.finished) ||
          (view === "Finished" && b.finished) ||
          tags(b.collections).includes(view))
      );
    })
    .sort((a, b) =>
      sort === "Title"
        ? title(a, data(a)).localeCompare(title(b, data(b)))
        : sort === "Author"
          ? (data(a).author || "").localeCompare(data(b).author || "")
          : data(b).opened - data(a).opened,
    );
  const recent =
    view === "Library" && !query && sort === "Recent" ? shown.find((i) => !data(i).finished && data(i).total) : undefined;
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
    setView("Library");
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
  const nav = (
    <nav className="bk-nav" aria-label="Books">
      {["Library", "Reading", "Finished", "Notebook", "Discover", ...shelves].map((s, n) => (
        <button
          key={n}
          aria-current={s === view ? "page" : undefined}
          onClick={() => {
            setView(s);
            search("");
            close();
          }}
        >
          <span aria-hidden>
            {n < 4 ? <Icon name={(["grid", "file", "check", "sticky"] as const)[n]} /> : s === "Discover" ? "✦" : "#"}
          </span>
          {s}
        </button>
      ))}
      <button onClick={() => setPanel("Settings")}>
        <span>
          <Icon name="settings" />
        </span>
        Settings
      </button>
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
    return (
      <article key={bookKey(i)} className={hero ? "bk-hero" : "bk-card"}>
        <button className="bk-open" onClick={() => open(i)}>
          <Cover item={i} b={b} />
          <div>
            {hero && <small>Continue reading</small>}
            <h3>{title(i, b)}</h3>
            {b.author && <p>{b.author}</p>}
            <small>
              {format(i)}
              {b.finished
                ? " · Finished"
                : b.total
                  ? " · " +
                    (format(i) === "PDF" ? "Page " : "Section ") +
                    (b.page + 1) +
                    " of " +
                    b.total +
                    " · " +
                    progress(b) +
                    "%"
                  : ""}
            </small>
            {!!b.total && <progress value={progress(b)} max="100" />}
            {hero && <span className="bk-resume">Resume →</span>}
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
            if (view === "Discover") document.querySelector<HTMLInputElement>('[aria-label="Search free ebooks"]')?.focus();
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
            <strong>Books</strong>
            {sync}
            <button className="bk-primary" disabled={!online || !!busy} onClick={() => setPanel("Add book")}>
              ＋ Add book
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
              onReset={() => resize(216)}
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
              {view !== "Discover" && (
                <div className="bk-toolbar">
                  <h1>{view}</h1>
                  {view !== "Notebook" && !!members.length && (
                    <>
                      <input
                        ref={input}
                        type="search"
                        aria-label="Search books"
                        placeholder="Search books"
                        value={query}
                        onChange={(e) => search(e.target.value)}
                      />
                      <select aria-label="Sort by" value={sort} onChange={(e) => order(e.target.value)}>
                        {["Recent", "Title", "Author"].map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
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
              {view === "Discover" ? (
                <Discover
                  interests={members
                    .filter((i) => data(i).opened)
                    .map((i) => ({ id: data(i).catalogId, title: title(i, data(i)), author: data(i).author }))}
                  select={(book) => {
                    setEditionError("");
                    setEdition(book);
                  }}
                />
              ) : view === "Notebook" ? (
                <Notebook items={members} lib={lib} jump={open} />
              ) : !members.length ? (
                <section className="bk-empty">
                  <PixelReadingRoom />
                  <h2>Your reading library</h2>
                  <p>Read PDFs and EPUBs, highlight passages and keep notes alongside your books.</p>
                  <div className="bk-empty-actions">
                    <button className="bk-primary" disabled={!online || !!busy} onClick={() => setPanel("Add book")}>
                      Choose from Drive
                    </button>
                    <button onClick={() => setView("Discover")}>Explore free books</button>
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
                <p className="bk-center">No books here yet.</p>
              ) : (
                <>
                  {recent && card(recent, true)}
                  <div className={list ? "bk-list" : "bk-grid"}>{shown.filter((i) => i !== recent).map((i) => card(i))}</div>
                </>
              )}
            </main>
          </div>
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
                <select value={folder} onChange={(e) => destination(e.target.value)}>
                  <option value="auto">Drive / Books</option>
                  <option value="">My files</option>
                  {folders.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.data.name}
                    </option>
                  ))}
                </select>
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
              <label>
                Theme
                <select value={theme} onChange={(e) => setTheme(e.target.value as ThemeId)}>
                  {THEMES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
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
              <p>{selected.data.name}</p>
              {(["title", "author", "collections"] as const).map((k) => (
                <label key={k}>
                  {k === "collections" ? "Collections (comma separated)" : k === "title" ? "Title" : "Author"}
                  <input
                    value={data(selected)[k] ?? ""}
                    onChange={(e) => lib.update(bookKey(selected), { [k]: e.target.value })}
                  />
                </label>
              ))}
              <button
                onClick={() => {
                  lib.update(bookKey(selected), { finished: !data(selected).finished });
                  close();
                }}
              >
                {data(selected).finished ? "Mark unfinished" : "Mark finished"}
              </button>
              <small>Read offline on this device. Use your password to unlock downloads, even after restarting.</small>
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
              <button className="bk-primary" onClick={close}>
                Done
              </button>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
