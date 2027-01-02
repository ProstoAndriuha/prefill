import { BrowserIcon } from "./BrowserIcons";

import { ChevronIcon, appLabel } from "./bits";

import type { SuiteModel } from "./useSuiteController";
export function LibraryHeading({ model }: { model: SuiteModel }) {
 const { app, labelFor, view, folder, search, sort, order, sortDir, setSortDir, typeFilter, setTypeFilter, layout, setLayout, source, filter, dupGroups, dupBusy, dupFailed, act, deleteForeverBatch, folderItem, home, parents, allTrashed, extraCopies, visible, folderDropProps } = model;
 return (
<div className="crumb">
                  {folder && app !== "drive" && (
                    <button aria-label="Back to parent folder" onClick={() => home(folderItem?.data.parent ?? "")}>
                      ←
                    </button>
                  )}
                  <div className="crumb-title">
                    {folder && app === "drive" && !search && (
                      <nav className="folder-breadcrumbs" aria-label="Folder path">
                        <button type="button" {...folderDropProps("")} onClick={() => home()}>My files</button>
                        {parents(folder).slice(0, -1).map((p) => (
                          <span key={p.id}><ChevronIcon dir="right" size={12} /><button type="button" {...folderDropProps(p.id)} onClick={() => home(p.id)}>{p.data.name}</button></span>
                        ))}
                      </nav>
                    )}
                    <h1>{search ? "Search results" : folder ? (folderItem?.data.name ?? "Folder") : labelFor(view)}</h1>
                    <span className="crumb-sub">
                      {view === "Duplicates"
                        ? dupBusy
                          ? "Checking for identical files…"
                          : dupFailed && !dupGroups?.length
                            ? "Scan incomplete"
                            : `${dupGroups?.length ?? 0} ${dupFailed ? "verified" : "duplicate"} ${dupGroups?.length === 1 ? "group" : "groups"} · ${extraCopies} extra ${extraCopies === 1 ? "copy" : "copies"}`
                        : view === "Attachments"
                          ? "Files that belong to other prefill apps"
                          : folder
                            ? `${visible.length} ${visible.length === 1 ? "item" : "items"} · encrypted`
                            : `${visible.length} ${visible.length === 1 ? "item" : "items"}${search ? ` matching “${search}”` : ""}`}
                    </span>
                  </div>
                  <div className="crumb-tools">
                    {app === "drive" && view !== "Trash" && (
                      <select aria-label="Filter by type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                        <option value="all">All types</option>
                        <option value="images">Images</option>
                        <option value="documents">Documents</option>
                        <option value="spreadsheets">Spreadsheets</option>
                        <option value="pdf">PDFs</option>
                        <option value="epub">EPUBs</option>
                        <option value="audio">Audio</option>
                        <option value="video">Video</option>
                        <option value="other">Other</option>
                      </select>
                    )}
                    {view === "Attachments" && (
                      <select aria-label="Filter by app" value={source} onChange={(e) => filter(e.target.value)}>
                        <option value="">All apps</option>
                        {["notes", "journal", "tasks", "docs", "sheets"].map((s) => (
                          <option key={s} value={s}>
                            {appLabel(s)}
                          </option>
                        ))}
                      </select>
                    )}
                    {view === "Trash" && allTrashed.length > 0 && (
                      <button
                        type="button"
                        className="empty-trash-btn"
                        onClick={() =>
                          act(() =>
                            deleteForeverBatch(
                              allTrashed,
                              `Permanently delete all ${allTrashed.length} item${allTrashed.length === 1 ? "" : "s"} in Trash? This cannot be undone.`,
                            ),
                          )
                        }
                      >
                        Empty Trash
                      </button>
                    )}
                    <select
                      aria-label="Sort by"
                      value={sort}
                      onChange={(e) => {
                        const col = e.target.value;
                        order(col);
                        setSortDir(col === "Name" ? "asc" : "desc");
                      }}
                    >
                      {["Updated", "Name", "Size"].map((s) => (
                        <option key={s} value={s}>{s === "Updated" && view === "Trash" ? "Trashed" : s}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="sort-dir-btn"
                      aria-label={`Sort direction: ${sortDir === "asc" ? "ascending" : "descending"}`}
                      title={sortDir === "asc" ? "Ascending (click to reverse)" : "Descending (click to reverse)"}
                      onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
                    >
                      {sortDir === "asc" ? "↑" : "↓"}
                    </button>
                    <div className="layout-toggle" role="group" aria-label="Layout">
                      <button type="button" aria-pressed={layout === "list"} title="List view" aria-label="List view" onClick={() => setLayout("list")}>
                        <BrowserIcon name="list" />
                      </button>
                      <button type="button" aria-pressed={layout === "grid"} title="Grid view" aria-label="Grid view" onClick={() => setLayout("grid")}>
                        <BrowserIcon name="grid" />
                      </button>
                    </div>
                  </div>
                </div>
 );
}
