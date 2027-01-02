import { BrowserIcon, BrowserFileIcon } from "./BrowserIcons";
import { handOffTo } from "../cross";
import { burstOn } from "../celebrate";
import { ImageThumb, SheetThumb, appLabel, docText, docWords, excerpt, fmtWhen, kindOf, linkLabel } from "./bits";

import type { SuiteModel } from "./useSuiteController";

export function LibraryGrid({ model }: { model: SuiteModel }) {
  const {
    app,
    phone,
    privateMode,
    items,
    view,
    checked,
    pick,
    moreMenu,
    newMenu,
    fileMenu,
    draggingIds,
    act,
    edit,
    save,
    usedIn,
    home,
    visible,
    selectRow,
    checkOne,
    startItemDrag,
    endItemDrag,
    folderDropProps,
    paletteOpenItem,
    showFileMenu,
  } = model;
  return (
<div className="card-grid">
                        {visible.map((i) => {
                          const d = i.data;
                          const t = d.type;
                          const kind = kindOf(i);
                          const on = checked.has(i.id);
                          const linksFor = usedIn(i);
                          const sub =
                            t === "folder"
                              ? (() => {
                                  const n = items.filter((v) => v.data.parent === i.id && !v.data.driveTrash).length;
                                  return `Folder · ${n} ${n === 1 ? "item" : "items"}`;
                                })()
                              : t === "docs"
                                ? `${docWords(d)} words · ${fmtWhen(d.updated ?? d.created)}`
                                : t === "sheets"
                                  ? `Spreadsheet · ${fmtWhen(d.updated ?? d.created)}`
                                  : `${linksFor[0] ? `${appLabel(linksFor[0].app)} · ${linkLabel(linksFor[0].name)}` : `${appLabel(i.source)} file`} · ${fmtWhen(d.updated ?? d.created)}`;
                          return (
                            <div
                              key={i.id}
                              data-item-id={i.id}
                              data-dragging={draggingIds.includes(i.id) ? "true" : undefined}
                              draggable={app === "drive" && view !== "Trash" && !d.driveTrash}
                              onDragStart={(e) => startItemDrag(e, i.id)}
                              onDragEnd={endItemDrag}
                              {...(t === "folder" && !d.driveTrash && app === "drive" ? folderDropProps(i.id) : {})}
                              className={`file-card${on ? " is-checked" : ""}`}
                              tabIndex={0}
                              onClickCapture={(e) => { if (app === "drive" && !phone && e.detail > 0 && (e.shiftKey || e.metaKey || e.ctrlKey) && (e.target as Element).closest(".card-open")) { e.preventDefault(); e.stopPropagation(); selectRow(i.id, e); } }}
                              onContextMenu={(e) => { e.preventDefault(); showFileMenu(i.id, e.clientX, e.clientY); }}
                              onKeyDown={(e) => {
                                if (e.target === e.currentTarget && e.key === " ") {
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
                                if (e.target === e.currentTarget && e.key === "Enter") { e.preventDefault(); paletteOpenItem(i); }
                              }}>
                              <label className="check-wrap card-check">
                                <input type="checkbox" aria-label={`Select ${d.name || "Untitled"}`} checked={on} onChange={() => checkOne(i.id)} />
                                <span aria-hidden className="pixel-check" />
                              </label>
                              <button
                                type="button"
                                className="card-open"
                                onClick={() => (t === "docs" || t === "sheets" ? (t === app ? act(() => edit(i)) : void handOffTo(t, "/" + t + "/#" + i.id)) : t === "folder" && !d.driveTrash ? home(i.id) : pick(i.id))}
                              >
                                <span className="card-preview">
                                  {kind === "image" && !privateMode ? (
                                    <ImageThumb item={i} className="card-thumb-img" />
                                  ) : t === "sheets" && !privateMode ? (
                                    <SheetThumb data={d} version={i.version} />
                                  ) : t === "docs" && !privateMode ? (
                                    <span className="card-doc-preview">{excerpt(docText(d), 130) || "Empty document"}</span>
                                  ) : privateMode ? (
                                    <span className="card-concealed">Hidden in Private mode</span>
                                  ) : (
                                    <BrowserFileIcon kind={kind} />
                                  )}
                                </span>
                                <span className="card-name">{d.name || "Untitled"}</span>
                                <span className="card-sub">{sub}</span>
                              </button>
                              <div className="card-actions">
                                <button
                                  type="button"
                                  className="star-btn"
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
                            </div>
                          );
                        })}
                      </div>
  );
}
