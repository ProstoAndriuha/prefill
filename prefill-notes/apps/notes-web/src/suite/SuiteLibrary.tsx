import { LibraryHeading } from "./LibraryHeading";

import { DocsHome, SheetsHome } from "./WorkspaceHomes";
import { AppGlyph } from "../AppMenu";
import { exportFolder } from "./export";
import { BulkSelectionSummary } from "./BulkSelectionSummary";
import { HomeDashboard } from "./Home";

import { LibraryRows } from "./LibraryRows";
import { LibraryGrid } from "./LibraryGrid";
import type { SuiteModel } from "./useSuiteController";

export function SuiteLibrary({ model }: { model: SuiteModel }) {
  const {
    me, currentAppId, app, items, view, folder, search, sizeMB, largeEnough, layout, checked, setChecked, setBulkMove, say, dupBusy, dupFailed, setDupRetry, act, edit, deleteForeverBatch, folderItem, create, allDocs, allSheets, visible, trigger, changeSize, checkedTrash, checkedFiles, fileBytes, allStarred, allVisibleChecked, toggleAll, bulkTrash, bulkRestore, bulkStar, bulkDownload, openHomeItem,
  } = model;
  return (
<section className={"library" + (view === "Home" ? " library--home" : "")}>
            {view === "Home" ? (
              <HomeDashboard me={me} items={items} onOpenItem={openHomeItem} search={search} />
            ) : (
              <>
                <LibraryHeading model={model} />

                {view === "Large files" && (
                  <div className="large-file-size">
                    <label>
                      Files over
                      <input
                        type="number"
                        min="1"
                        step="any"
                        aria-label="Files over (MB)"
                        aria-invalid={!largeEnough}
                        aria-describedby={!largeEnough ? "file-size-hint" : undefined}
                        value={sizeMB}
                        onChange={(e) => changeSize(e.target.value)}
                      />
                      MB
                    </label>
                    <div>
                      {[10, 100].map((size) => (
                        <button type="button" key={size} aria-pressed={Number(sizeMB) === size} onClick={() => changeSize(String(size))}>
                          {size} MB
                        </button>
                      ))}
                      <button type="button" disabled={sizeMB === "1"} onClick={() => changeSize("1")}>Reset</button>
                    </div>
                  </div>
                )}

                {view === "Duplicates" && dupFailed > 0 && (
                  <div role="status" className="tools">
                    Scan incomplete: {dupFailed} {dupFailed === 1 ? "file" : "files"} could not be checked. Any verified duplicates are shown below.
                    {" "}<button type="button" disabled={dupBusy} onClick={() => setDupRetry((n) => n + 1)}>Retry scan</button>
                  </div>
                )}

                {!search && !folder && view === "My files" && app === "docs" && <DocsHome docs={allDocs} onOpen={(i) => act(() => edit(i))} onCreate={() => act(() => create("docs"))} onTemplate={(t) => act(() => create("docs", undefined, t))} />}
                {!search && !folder && view === "My files" && app === "sheets" && <SheetsHome sheets={allSheets} onOpen={(i) => act(() => edit(i))} onCreate={() => act(() => create("sheets"))} onTemplate={(t) => act(() => create("sheets", undefined, t))} />}

                {!(view === "My files" && !search && !folder && app !== "drive" && visible.length === 0) && (
                  <>
          {checked.size > 0 && (
            <div className="bulk-bar" role="region" aria-label="Bulk actions">
              {currentAppId === "drive" ? <BulkSelectionSummary count={checked.size} fileBytes={fileBytes} /> : <b>{checked.size} selected</b>}
              {view === "Trash" ? (
                <>
                  <button type="button" onClick={() => act(bulkRestore)}>Restore</button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() =>
                      act(() =>
                        deleteForeverBatch(
                          checkedTrash,
                          `Permanently delete ${checkedTrash.length} item${checkedTrash.length === 1 ? "" : "s"}? This cannot be undone.`,
                        ),
                      )
                    }
                  >
                    Delete permanently
                  </button>
                </>
              ) : <>
              <button type="button" onClick={() => act(bulkStar)}>
                {allStarred ? "★ Unstar" : "☆ Star"}
              </button>
              {checkedFiles.length > 0 && (
                <button type="button" onClick={() => act(bulkDownload)}>
                  ↓ Download
                </button>
              )}
              <button type="button" onClick={() => setBulkMove(true)}>
                Move…
              </button>
              <button type="button" className="danger" onClick={() => act(bulkTrash)}>
                Move to Trash
              </button>
              </>}
              <button type="button" className="bulk-clear" aria-label="Clear selection" onClick={() => setChecked(new Set())}>
                ×
              </button>
            </div>
          )}
                    <div className="listing-head">
                      <label className="check-wrap">
                        <input type="checkbox" aria-label="Select all visible items" checked={allVisibleChecked} onChange={toggleAll} />
                        <span aria-hidden className="pixel-check" />
                      </label>
                      <h2 className="listing-title">
                        {app === "docs" && view === "My files" ? "All documents" : app === "sheets" && view === "My files" ? "All spreadsheets" : view === "Trash" ? "Trash" : view === "Starred" ? "Starred" : view === "Attachments" ? "Attachments" : view === "Recent" ? "Recent" : folder ? folderItem?.data.name : view === "My files" ? "All files" : view}
                      </h2>
                      {app === "drive" && view === "My files" && !search && (
                        <button className="mast-action" onClick={() => act(() => exportFolder(items, folder, say))}>
                          Export folder
                        </button>
                      )}
                    </div>
                    {layout === "list" ? (
                      <LibraryRows model={model} />
                    ) : (
                      <LibraryGrid model={model} />
                    )}
                    {!visible.length && (
                      <div className="empty">
                        <AppGlyph id={app} size={48} />
                        <h2>
                          {search
                            ? "No matching files"
                            : view === "Duplicates"
                              ? dupBusy
                                ? "Checking for duplicates…"
                                : dupFailed > 0
                                  ? "Duplicate scan incomplete"
                                  : "No duplicates found"
                              : view === "My files"
                                ? "Nothing here yet"
                                : view === "Images" || view === "PDFs" || view === "Large files" || view === "Recently modified"
                                  ? `No ${view.toLowerCase()}`
                                  : view + " is empty"}
                        </h2>
                        {view === "Large files" && (
                          <p id="file-size-hint" role="status">
                            {!largeEnough
                              ? "Enter a size of at least 1 MB."
                              : Number(sizeMB) === 1
                                ? "No files over 1 MB match your current filters."
                                : `No files over ${sizeMB} MB match. Try a smaller size or change your filters.`}
                          </p>
                        )}
                        {view === "My files" && !search && app === "drive" && (
                          <button className="solid empty-btn" onClick={trigger}>
                            Drop files here or browse
                          </button>
                        )}
                        {view === "My files" && !search && app !== "drive" && (
                          <button className="solid empty-btn" onClick={() => act(() => create(app))}>
                            Create your first {app === "docs" ? "document" : "spreadsheet"}
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </section>
  );
}
