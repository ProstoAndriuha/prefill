import { EditionCover } from "./Discover";

import { bookKey } from "./model";

import { Dialog } from "./books-tools";
import type { useBooksController } from "./useBooksController";

export function BooksSection({ c, edition }: { c: ReturnType<typeof useBooksController>; edition: NonNullable<ReturnType<typeof useBooksController>["edition"]> }) {
  const {
    lib,
    prepareController,
    setEdition,
    editionError,
    busy,
    open,
    savedEdition,
    similarEdition,
    acquire,
    online,
  } = c;
  return (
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
  );
}
