import { BrowserIcon, BrowserFileIcon } from "./BrowserIcons";
import { format as bookFormat } from "./books/model";
import { switchApp } from "../handoff";
import { formatBytes } from "../format";
import { isFile } from "./storage";
import { burstOn } from "../celebrate";
import { ImageThumb, appLabel, docText, docWords, excerpt, fmtBytes, fmtWhen, itemBytes, kindOf, linkLabel } from "./bits";

import type { SuiteModel } from "./useSuiteController";

export function LibraryRows({ model }: { model: SuiteModel }) {
  const {
    app,
    phone,
    privateMode,
    items,
    view,
    sort,
    sortDir,
    pickSort,
    checked,
    pick,
    moreMenu,
    newMenu,
    fileMenu,
    dupGroups,
    draggingIds,
    ask,
    act,
    edit,
    save,
    usedIn,
    trash,
    deleteForeverBatch,
    home,
    visible,
    selectRow,
    checkOne,
    startItemDrag,
    endItemDrag,
    folderDropProps,
    downloadItem,
    paletteOpenItem,
    showFileMenu,
  } = model;
  return (
<>
                        <div className={`listing labels${app !== "drive" ? " no-size" : ""}`}>
                          <span />
                          <span>
                            <button type="button" onClick={() => pickSort("Name")} aria-label="Sort by name">
                              Name {sort === "Name" && (sortDir === "asc" ? "↑" : "↓")}
                            </button>
                          </span>
                          <span>{app === "docs" ? "Words" : app === "sheets" ? "Sheets" : "App"}</span>
                          {app === "drive" && (
                            <span className="col-size">
                              <button type="button" onClick={() => pickSort("Size")} aria-label="Sort by size">
                                Size {sort === "Size" && (sortDir === "asc" ? "↑" : "↓")}
                              </button>
                            </span>
                          )}
                          <span>
                            <button type="button" onClick={() => pickSort("Updated")} aria-label={view === "Trash" ? "Sort by trashed date" : "Sort by last modified"}>
                              {view === "Trash" ? "Trashed" : "Last modified"} {sort === "Updated" && (sortDir === "asc" ? "↑" : "↓")}
                            </button>
                          </span>
                          <span />
                          <span />
                        </div>
                        {visible.map((i, index) => {
                          const d = i.data;
                          const t = d.type;
                          const kind = kindOf(i);
                          const linksFor = usedIn(i);
                          const sub =
                            t === "folder"
                              ? (() => {
                                  const n = items.filter((v) => v.data.parent === i.id && !v.data.driveTrash).length;
                                  return `${n} ${n === 1 ? "item" : "items"}`;
                                })()
                              : app === "docs" || t === "docs"
                                ? `${docWords(d)} words · ${privateMode ? "Document" : excerpt(docText(d), 72) || "Empty document"}`
                                : t === "sheets"
                                  ? `Spreadsheet · ${linksFor.length ? `used in ${linksFor[0].name}` : "in Drive"}`
                                  : linksFor[0]
                                    ? `${appLabel(linksFor[0].app)} · ${linkLabel(linksFor[0].name)}`
                                    : `${appLabel(i.source)} file`;
                          const on = checked.has(i.id);
                          const middle = app === "docs" ? (t === "docs" ? String(docWords(d)) : "—") : app === "sheets" ? (t === "sheets" ? "1+" : "—") : appLabel(t === "docs" || t === "sheets" ? t : i.source);
                          const linkOpen = (e: React.MouseEvent) => {
                            if (t === "docs" || t === "sheets") {
                              if (t === app) {
                                e.preventDefault();
                                act(() => edit(i));
                              } else void switchApp(e as React.MouseEvent<HTMLAnchorElement>, t);
                            }
                          };
                          const row = (
                            <div
                              key={i.id}
                              data-item-id={i.id}
                              data-dragging={draggingIds.includes(i.id) ? "true" : undefined}
                              draggable={app === "drive" && view !== "Trash" && !d.driveTrash}
                              onDragStart={(e) => startItemDrag(e, i.id)}
                              onDragEnd={endItemDrag}
                              {...(t === "folder" && !d.driveTrash && app === "drive" ? folderDropProps(i.id) : {})}
                              className={`listing${on ? " is-checked" : ""}${app !== "drive" ? " no-size" : ""}`}
                              onClickCapture={(e) => {
                                if (app === "drive" && !phone && e.detail > 0 && (e.shiftKey || e.metaKey || e.ctrlKey) && (e.target as Element).closest(".listing-main")) {
                                  e.preventDefault(); e.stopPropagation(); selectRow(i.id, e);
                                }
                              }}
                              onContextMenu={(e) => { e.preventDefault(); showFileMenu(i.id, e.clientX, e.clientY); }}
                              tabIndex={0}
                              onFocus={() => undefined}
                              onKeyDown={(e) => {
                                if (e.key === " " && e.target === e.currentTarget) {
                                  e.preventDefault();
                                  if (app === "drive" && !fileMenu && !newMenu && !moreMenu && checked.size === 1) {
                                    const only = visible.find((item) => checked.has(item.id));
                                    if (only) {
                                      pick(only.id);
                                      return;
                                    }
                                  }
                                  checkOne(i.id);
                                }
                                if (e.key === "Enter" && e.target === e.currentTarget) { e.preventDefault(); paletteOpenItem(i); }
                              }}
                            >
                              <label className="check-wrap" onClick={(e) => e.stopPropagation()}>
                                <input type="checkbox" aria-label={`Select ${d.name || "Untitled"}`} checked={on} onChange={() => checkOne(i.id)} />
                                <span aria-hidden className="pixel-check" />
                              </label>
                              <div className="listing-name">
                                {t === "docs" || t === "sheets" ? (
                                  <a href={"/" + t + "/#" + i.id} draggable={false} onClick={linkOpen} className="listing-main">
                                    <span className="row-thumb">
                                      {kind === "image" && !privateMode ? <ImageThumb item={i} /> : <BrowserFileIcon kind={kind} />}
                                    </span>
                                    <span className="row-text">
                                      <b>{d.name || "Untitled"}</b>
                                      <small>
                                        {sub}
                                        <span className="row-sub-mobile"> · {fmtWhen(view === "Trash" ? (d.driveTrash ?? d.updated ?? d.created) : (d.updated ?? d.created))}</span>
                                      </small>
                                    </span>
                                  </a>
                                ) : (
                                  <button type="button" className="listing-main" onClick={() => (t === "folder" && !d.driveTrash ? home(i.id) : pick(i.id))}>
                                    <span className="row-thumb">{kind === "image" && !privateMode ? <ImageThumb item={i} /> : <BrowserFileIcon kind={kind} />}</span>
                                    <span className="row-text">
                                      <b>{d.name || "Untitled"}</b>
                                      <small>
                                        {sub}
                                        <span className="row-sub-mobile"> · {fmtWhen(view === "Trash" ? (d.driveTrash ?? d.updated ?? d.created) : (d.updated ?? d.created))}</span>
                                      </small>
                                    </span>
                                  </button>
                                )}
                              </div>
                              <span className="col-mid">{middle}</span>
                              {app === "drive" && <span className="col-size">{d.size ? formatBytes(d.size) : kind === "image" || t === "docs" || t === "sheets" ? fmtBytes(itemBytes(i)) : "—"}</span>}
                              <span className="col-date">{fmtWhen(view === "Trash" ? (d.driveTrash ?? d.updated ?? d.created) : (d.updated ?? d.created))}</span>
                              {app === "drive" && !phone && (
                                <div
                                  className="row-quick-actions"
                                  role="group"
                                  aria-label={`Quick actions for ${d.name || "Untitled"}`}
                                  onClick={(e) => e.stopPropagation()}
                                  onDoubleClick={(e) => e.stopPropagation()}
                                >
                                  {view === "Trash" || d.driveTrash ? (
                                    <>
                                      <button
                                        type="button"
                                        className="row-quick-btn"
                                        title="Restore"
                                        aria-label={`Restore ${d.name || "Untitled"}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          act(() => trash(i, false));
                                        }}
                                      >
                                        <BrowserIcon name="restore" />
                                      </button>
                                      <button
                                        type="button"
                                        className="row-quick-btn is-danger"
                                        title="Delete permanently"
                                        aria-label={`Delete ${d.name || "Untitled"} permanently`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          act(() =>
                                            deleteForeverBatch(
                                              [i],
                                              "Permanently delete " + (d.name || "Untitled") + " everywhere? " + (bookFormat(i) ? "Reading notes will also be deleted. " : "") + "This cannot be undone.",
                                            ),
                                          );
                                        }}
                                      >
                                        <BrowserIcon name="delete-forever" />
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      {(isFile(i) || t === "docs" || t === "sheets") && (
                                        <button
                                          type="button"
                                          className="row-quick-btn"
                                          title="Download"
                                          aria-label={`Download ${d.name || "Untitled"}`}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            act(() => downloadItem(i));
                                          }}
                                        >
                                          <BrowserIcon name="download" />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="row-quick-btn"
                                        title="Rename"
                                        aria-label={`Rename ${d.name || "Untitled"}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          act(async () => {
                                            const name = (await ask("Rename", d.name, "Rename"))?.trim();
                                            if (name) await save({ ...i, data: { ...d, name } });
                                          });
                                        }}
                                      >
                                        <BrowserIcon name="rename" />
                                      </button>
                                      <button
                                        type="button"
                                        className="row-quick-btn is-danger"
                                        title="Move to Trash"
                                        aria-label={`Move ${d.name || "Untitled"} to Trash`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          act(() => trash(i));
                                        }}
                                      >
                                        <BrowserIcon name="trash" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                              <button
                                type="button"
                                className="star-btn"
                                title={d.star ? "Unstar" : "Star"}
                                aria-label={d.star ? `Unstar ${d.name}` : `Star ${d.name}`}
                                aria-pressed={!!d.star}
                                onClick={(e) => {
                                  if (!d.star) burstOn(e.currentTarget, { count: 18, distance: 44, size: 4 });
                                  act(() => save({ ...i, data: { ...d, star: !d.star } }));
                                }}
                              >
                                <BrowserIcon name="star" />
                              </button>
                              <button type="button" className="more-btn" aria-label={"Actions for " + d.name} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); showFileMenu(i.id, r.right - 210, r.bottom + 4); }}>
                                <BrowserIcon name="more" />
                              </button>
                            </div>
                          );
                          if (view === "Duplicates" && dupGroups) {
                            const g = dupGroups.find((grp) => grp.some((x) => x.id === i.id));
                            const first = g && !g.some((file) => file.id === visible[index - 1]?.id);
                            return (
                              <div key={i.id} className="dup-item">
                                {first && (
                                  <div className="dup-head">
                                    <b>{g!.length} identical copies</b>
                                    <span>
                                      {g!.length - 1} extra {g!.length - 1 === 1 ? "copy uses" : "copies use"} {fmtBytes(itemBytes(g![0]) * (g!.length - 1))}. Check where each file is used before removing copies.
                                    </span>
                                  </div>
                                )}
                                {row}
                              </div>
                            );
                          }
                          return row;
                        })}
                      </>
  );
}
