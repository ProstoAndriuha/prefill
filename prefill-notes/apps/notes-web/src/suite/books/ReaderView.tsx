import { ReaderActions } from "./ReaderActions";
import { ReaderAnnotation } from "./ReaderAnnotation";
import { ReaderPanelPdfCopy } from "./ReaderPanelPdfCopy";
import { ReaderPanelTools } from "./ReaderPanelTools";
import { ReaderPanelLayout } from "./ReaderPanelLayout";
import { ReaderPanelNotebook } from "./ReaderPanelNotebook";
import { ReaderPanelFind } from "./ReaderPanelFind";
import { ReaderPanelContents } from "./ReaderPanelContents";

import { Contents } from "./Contents";

import { Icon } from "../../icons";

import { title } from "./model";

import { ReaderGlyph } from "./reader-tools";
import type { useReaderController } from "./useReaderController";
import { ReaderSection } from "./ReaderSection";

export function ReaderView({ c }: { c: ReturnType<typeof useReaderController> }) {
  const {
    item,
    lib,
    book,
    back,
    sync,
    file,
    pdf,
    popup,
    pin,
    pinContents,
    source,
    error,
    panel,
    page,
    focus,
    hide,
    prefs,
    accumulated,
    accumulate,
    selected,
    turnHint,
    pos,
    bookmark,
    active,
    fixed,
    update,
    close,
    pane,
    editor,
    add,
    go,
  } = c;
  return (
    <section
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" && (e.clientY < 44 || e.clientY > innerHeight - 44)) hide(false);
      }}
      className={"bk-reader " + (focus ? "bk-focus" : "")}
      data-theme-book={prefs.theme}
    >
      <header className="bk-head">
        <button onClick={back} aria-label="Back to library">
          <ReaderGlyph name="back" /> <span>Library</span>
        </button>
        <strong title={title(item, book)}>{title(item, book)}</strong>
        {sync}
        <div className="bk-head-actions">
          <button onClick={() => pane("Contents")} aria-label="Contents" title="Contents" aria-pressed={panel === "Contents"}>
            <ReaderGlyph name="contents" />
          </button>
          <button onClick={() => pane("Find")} aria-label="Find in book" title="Find in book" aria-pressed={panel === "Find"}>
            <ReaderGlyph name="search" />
          </button>
          <button aria-label="Reading settings" title="Reading settings" aria-pressed={panel === "Layout"} onClick={() => pane("Layout")}>
            {pdf ? <Icon name="fit" /> : <span className="bk-aa">Aa</span>}
          </button>
          <button
            aria-label={bookmark ? "Edit bookmark" : "Bookmark"}
            title={bookmark ? "Edit bookmark" : "Bookmark"}
            data-bookmarked={!!bookmark}
            onClick={() => (bookmark ? editor(bookmark) : add("Bookmark", true))}
          >
            <ReaderGlyph name="bookmark" />
          </button>
          <button aria-pressed={panel === "Tools"} onClick={() => pane("Tools")}>Tools</button>
        </div>
      </header>
      {error ? (
        <p className="bk-center" role="alert">
          {error}
        </p>
      ) : !source ? (
        <p className="bk-center">Opening book…</p>
      ) : (
        <>
          {lib.remote?.file === file && (
            <div className="bk-line" role="status">
              Another device reached {source.labels[lib.remote.page]}.
              <button
                onClick={() => {
                  const remote = lib.remote!;
                  lib.remote = undefined;
                  go(remote.page, remote.offset, true);
                }}
              >
                Resume there
              </button>
              <button
                onClick={() => {
                  lib.remote = undefined;
                  update({ page, offset: pos.current });
                }}
              >
                Stay here
              </button>
            </div>
          )}
          <dialog
            ref={popup}
            className="bk-dialog bk-figure"
            onClick={(e) => {
              if (e.target === popup.current) popup.current.close();
            }}
          >
            <section>
              <header>
                <strong>{title(item, book)}</strong>
                <button onClick={() => popup.current?.close()}>Return to book</button>
              </header>
              <article />
            </section>
          </dialog>
          <div className="bk-body">
            {pin && (
              <aside className="bk-docked">
                <header>
                  <strong>Contents</strong>
                  <button onClick={() => pinContents(false)}>Unpin</button>
                </header>
                <Contents source={source} page={page} jump={(n) => go(n, 0, true)} />
              </aside>
            )}
            <ReaderSection c={c} source={source} />
            {turnHint && <div key={turnHint} className={"bk-turn-hint bk-turn-" + turnHint} aria-hidden="true" />}
            {panel && (
              <aside className={"bk-panel " + (prefs.leftHand && panel === "Tools" ? "bk-left" : "")} aria-label={panel}>
                <header>
                  <h2>{panel === "Layout" && !fixed ? "Appearance" : panel}</h2>
                  <button onClick={close}>{active ? "Done" : "Close"}</button>
                </header>
                <ReaderPanelContents c={c} source={source} />
                <ReaderPanelFind c={c} source={source} />
                <ReaderPanelNotebook c={c} />
                <ReaderPanelLayout c={c} />
                <ReaderPanelTools c={c} source={source} />
                <ReaderPanelPdfCopy c={c} />
                <ReaderAnnotation c={c} source={source} />
              </aside>
            )}
          </div>
          {!!accumulated.length && !selected.length && (
            <div className="bk-line" role="status">
              Select more text on any page or chapter.<button onClick={() => add("Highlight")}>Highlight saved range</button>
              <button onClick={() => accumulate([])}>Discard range</button>
            </div>
          )}
          <div role="status" aria-live="polite" className={c.copyMessage ? "bk-line" : undefined}>{c.copyMessage}</div>
          <ReaderActions c={c} />
        </>
      )}
    </section>
  );
}
