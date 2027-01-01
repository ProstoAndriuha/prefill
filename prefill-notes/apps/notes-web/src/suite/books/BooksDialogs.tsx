import { MotionSetting } from "../../../../../../prefill-web/src/shared/MotionSetting";
import { ChevronDown } from "../../../../../../prefill-web/src/shared/ChevronDown";
import { burstOn } from "../../celebrate";

import { handOffTo } from "../../cross";
import { setTheme, THEMES, type ThemeId } from "../../theme";
import { title, format, bookKey, initial } from "./model";
import { Dialog, Cover } from "./books-tools";
import type { useBooksController } from "./useBooksController";

export function BooksDialogs({ c }: { c: ReturnType<typeof useBooksController> }) {
  const {
    onOpenSecurity,
    onLogout,
    lib,
    panel,
    error,
    folder,
    destination,
    selected,
    filter,
    find,
    theme,
    close,
    run,
    files,
    folders,
    data,
    open,
    receive,
    nav,
  } = c;
  return (
    <>{panel && (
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
      )}</>
  );
}
