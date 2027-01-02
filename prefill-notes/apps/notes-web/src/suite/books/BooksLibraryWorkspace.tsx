import { ChevronDown } from "../../../../../../prefill-web/src/shared/ChevronDown";

import { Sash } from "../../Sash";
import { Icon } from "../../icons";

import { Discover, LibraryIllustration } from "./Discover";

import { title } from "./model";
import { type BookFormatFilter } from "./library-filter";
import { Notebook } from "./Notebook";
import { ShelfGlyph } from "./books-tools";
import type { useBooksController } from "./useBooksController";

export function BooksLibraryWorkspace({ c }: { c: ReturnType<typeof useBooksController> }) {
  const {
    sidebar,
    resize,
    start,
    adjust,
    lib,
    file,
    setPanel,
    view,
    setView,
    query,
    search,
    bookFormat,
    setBookFormat,
    sort,
    order,
    list,
    toggle,
    uploadController,
    setEdition,
    setEditionError,
    busy,
    input,
    stop,
    run,
    data,
    open,
    isBuiltin,
    members,
    shown,
    recent,
    remainingBooks,
    receive,
    nav,
    online,
    card,
  } = c;
  return (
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
  );
}
