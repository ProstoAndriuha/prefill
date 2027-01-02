import { BooksDialogs } from "./BooksDialogs";

import { SuiteWordmark } from "../../../../../../prefill-web/src/SuiteWordmark";

import { Icon } from "../../icons";
import { Suspense } from "react";
import { AppRail, AppMenuButton } from "../../AppRail";

import { isSameView, type BooksView } from "./model";

import { Reader, ShelfGlyph, Dialog } from "./books-tools";
import type { useBooksController } from "./useBooksController";
import { BooksSection } from "./BooksSection";
import { BooksLibraryWorkspace } from "./BooksLibraryWorkspace";

export function BooksView({ c }: { c: ReturnType<typeof useBooksController> }) {
  const {
    me,
    onOpenSecurity,
    lib,
    file,
    setPanel,
    view,
    setView,
    search,
    duplicate,
    retry,
    setRetry,
    retryOptions,
    edition,
    error,
    fail,
    busy,
    input,
    close,
    run,
    current,
    data,
    open,
    isBuiltin,
    receive,
    online,
    sync,
  } = c;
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
          <BooksLibraryWorkspace c={c} />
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
        <BooksSection c={c} edition={edition} />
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
      <BooksDialogs c={c} />
    </div>
  );
}
