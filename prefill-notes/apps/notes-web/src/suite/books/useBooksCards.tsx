import { Icon } from "../../icons";

import { type Item } from "../storage";

import { title, progress, bookKey } from "./model";
import { describeBookStatus } from "./library-filter";

import { Cover } from "./books-tools";
import type { BooksProps } from "./useBooksState";
import type { useBooksState } from "./useBooksState";
import type { useBooksLibrary } from "./useBooksLibrary";
import type { useBooksUpload } from "./useBooksUpload";
import type { useBooksAcquisition } from "./useBooksAcquisition";
import type { useBooksNavigation } from "./useBooksNavigation";

export function useBooksCards(previous: BooksProps & ReturnType<typeof useBooksState> & ReturnType<typeof useBooksLibrary> & ReturnType<typeof useBooksUpload> & ReturnType<typeof useBooksAcquisition> & ReturnType<typeof useBooksNavigation>) {
  const {
    lib,
    run,
    data,
    open,
    details,
    online,
  } = previous;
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

  return {
    sync,
    card,
  };
}
