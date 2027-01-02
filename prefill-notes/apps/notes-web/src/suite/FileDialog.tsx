import { useState } from "react";
import { bookKey, format as bookFormat } from "./books/model";
import { handOffTo } from "../cross";
import { formatBytes } from "../format";
import { FOLDER_COLORS, PIXEL_ICON_NAMES, PixelIcon } from "../screens/PageBits";
import { ChevronIcon, FileGlyph, FilePreview, appLabel, fmtWhen, kindOf, linkLabel, useAttachmentImage } from "./bits";
import { Modal } from "./Modal";
import { isFile, type Item, type Link } from "./storage";
import { workspaceFileType } from "./import-formats";

const fmtExactDate = (ms: number) => new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

/** One file's preview and actions: a compact toolbar of primary actions, the rest in one contextual menu. */
export function FileDialog({
  item,
  items,
  usedIn,
  parents,
  move,
  onToggleMove,
  onClose,
  onShare,
  onSave,
  onRename,
  onDuplicate,
  onExportFolder,
  onDownload,
  onOpenAsCopy,
  onSwitchDoc,
  onTrash,
  onRestore,
  onDeleteForever,
  onMoveTo,
  used,
}: {
  item: Item;
  items: Item[];
  usedIn: Link[];
  parents: (id: string) => Item[];
  move: boolean;
  onToggleMove: () => void;
  onClose: () => void;
  onShare: () => void;
  onSave: (next: Item) => void;
  onRename: () => void;
  onDuplicate: () => void;
  onExportFolder: () => void;
  onDownload: () => void;
  onOpenAsCopy: () => void;
  onSwitchDoc: (app: "docs" | "sheets", id: string) => void;
  onTrash: () => void;
  onRestore: () => void;
  onDeleteForever: (askFirst: boolean) => void;
  onMoveTo: (target: string) => void;
  used: boolean;
}) {
  const d = item.data;
  const kind = kindOf(item);
  const trash = !!d.driveTrash;
  const isImg = kind === "image";
  const image = useAttachmentImage(isImg && !trash ? item : undefined);
  const [more, setMore] = useState(false);
  const [folderIcon, setFolderIcon] = useState(d.icon ?? "");
  const [folderColor, setFolderColor] = useState(d.color ?? "");
  const canOpenIn = trash ? null : isFile(item) ? workspaceFileType(d.name) : d.type === "docs" || d.type === "sheets" ? d.type : null;
  const appName = canOpenIn === "sheets" ? "Sheets" : canOpenIn === "docs" ? "Docs" : "";
  const docAccent = (() => {
    if (d.type === "docs") return "A48BEA";
    if (d.type === "sheets") return "4DC5B1";
    if (kind === "image") return "72A8E8";
    if (kind === "csv") return "4DC5B1";
    if (kind === "markdown") return "A48BEA";
    if (kind === "pdf") return "E89570";
    if (kind === "audio") return "E6BE58";
    return "b8b3a7";
  })();
  const folderTargets = ["", ...items.filter((i) => i.data.type === "folder" && !i.data.driveTrash && !parents(i.id).some((p) => p.id === item.id)).map((i) => i.id)];
  const primary = !trash && canOpenIn ? (
    <button
      type="button"
      className="solid primary-action"
      onClick={() => {
        if (isFile(item)) onOpenAsCopy();
        else onSwitchDoc(canOpenIn as "docs" | "sheets", item.id);
      }}
    >
      {isFile(item) ? `Open in ${appName}` : `Open ${appName}`}
    </button>
  ) : null;
  return (
    <Modal close={onClose} label={d.name}>
      <div className="file-dialog" style={{ ["--fd-accent" as string]: "#" + docAccent }}>
        <div className="file-dialog-head">
          <span className="fd-glyph">
            <FileGlyph kind={kind} size={26} tile />
          </span>
          <div className="min-w-0">
            <h2>{d.name || "Untitled"}</h2>
            <p className="fd-meta">
              {appLabel(d.type === "docs" || d.type === "sheets" ? d.type : item.source)}
              {usedIn[0] ? (
                <>
                  {" · from "}
                  {usedIn[0].id ? (
                    <button type="button" className="fd-link" onClick={() => void handOffTo(usedIn[0].app as "notes" | "journal" | "tasks" | "docs" | "sheets", `/${usedIn[0].app}/#${usedIn[0].id}`)}>
                      {linkLabel(usedIn[0].name)}
                    </button>
                  ) : (
                    linkLabel(usedIn[0].name)
                  )}
                </>
              ) : null}
              {" · "}
              {fmtWhen(d.updated ?? d.created)}
              {d.size ? ` · ${formatBytes(d.size)}` : ""}
            </p>
          </div>
        </div>
        {trash ? (
          <p className="fd-trash-note">This item is in Trash. Restore it to open, share or move it again.</p>
        ) : (
          <div className="fd-preview">
            <FilePreview item={item} image={isImg ? image : undefined} onDownload={isFile(item) ? onDownload : undefined} onOpenApp={canOpenIn ? () => (isFile(item) ? onOpenAsCopy() : onSwitchDoc(canOpenIn as "docs" | "sheets", item.id)) : undefined} />
          </div>
        )}
        {!trash && isFile(item) && /\.(gdoc|gsheet|doc|xls)$/i.test(d.name) && (
          <p className="preview-note">Export the original as Word (.docx) or Excel (.xlsx) to open an editable copy here.</p>
        )}
        {!trash && usedIn.length > 0 && (
          <div className="fd-usedin">
            <span className="fd-label">Used in</span>
            {usedIn.map((l) => (
              <button key={l.app + l.id} type="button" className="fd-link" onClick={() => void handOffTo(l.app as "notes" | "journal" | "tasks" | "docs" | "sheets", `/${l.app}/#${l.id}`)}>
                {appLabel(l.app)} / {linkLabel(l.name)} →
              </button>
            ))}
          </div>
        )}
        {d.type === "folder" && !trash && (
          <div className="fd-folder-style">
            <div>
              <span className="fd-label">Folder icon</span>
              <div className="fd-swatches">
                <button type="button" aria-label="No icon" aria-pressed={!folderIcon} className={!folderIcon ? "on" : ""} onClick={() => setFolderIcon("")}>
                  none
                </button>
                {PIXEL_ICON_NAMES.map((n) => (
                  <button key={n} type="button" aria-label={n} title={n} aria-pressed={folderIcon === n} className={folderIcon === n ? "on" : ""} onClick={() => setFolderIcon(n)}>
                    <PixelIcon name={n} size={16} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="fd-label">Folder colour</span>
              <div className="fd-swatches">
                <button type="button" aria-label="No colour" aria-pressed={!folderColor} className={!folderColor ? "on" : ""} onClick={() => setFolderColor("")}>
                  none
                </button>
                {FOLDER_COLORS.map((c) => (
                  <button key={c.id} type="button" aria-label={c.label} title={c.label} aria-pressed={folderColor === c.id} className={`fd-color ${folderColor === c.id ? "on" : ""}`} style={{ background: c.id }} onClick={() => setFolderColor(c.id)} />
                ))}
              </div>
            </div>
            <div className="fd-folder-style-actions">
              <button type="button" className="solid primary-action" onClick={() => onSave({ ...item, data: { ...d, icon: folderIcon || undefined, color: folderColor || undefined } })}>
                Save folder style
              </button>
            </div>
          </div>
        )}
        <dl className="fd-details-grid" aria-label="File metadata">
          <dt>Created</dt>
          <dd>{fmtExactDate(d.created)}</dd>
          <dt>Modified</dt>
          <dd>{fmtExactDate(d.updated ?? d.created)}</dd>
          {d.driveTrash ? (
            <>
              <dt>Trashed</dt>
              <dd>{fmtExactDate(d.driveTrash)}</dd>
            </>
          ) : null}
          {d.mime ? (
            <>
              <dt>MIME</dt>
              <dd>{d.mime}</dd>
            </>
          ) : null}
          {d.size ? (
            <>
              <dt>Size</dt>
              <dd>{formatBytes(d.size)}</dd>
            </>
          ) : null}
        </dl>
        {move && (
          <div className="fd-move-list">
            <span className="fd-label">Move to</span>
            {folderTargets.map((id) => (
              <button type="button" key={id || "root"} className="choice" onClick={() => onMoveTo(id)}>
                My files {id ? "/ " + parents(id).map((p) => p.data.name).join(" / ") : ""}
              </button>
            ))}
          </div>
        )}
        <div className="fd-toolbar">
          {trash ? (
            <>
              <button type="button" className="solid primary-action" onClick={onRestore}>
                Restore
              </button>
              <button type="button" className="danger" onClick={() => onDeleteForever(true)}>
                Delete permanently
              </button>
            </>
          ) : (
            <>
              {primary}
              {bookFormat(item) && <button type="button" onClick={() => void handOffTo("books", "/books/read/" + bookKey(item))}>Open in Books</button>}
              {(isFile(item) || d.type === "docs" || d.type === "sheets") && (
                <button type="button" onClick={onDownload}>
                  Download
                </button>
              )}
              {(isFile(item) || d.type === "docs" || d.type === "sheets") && (
                <button type="button" onClick={onShare}>
                  Share
                </button>
              )}
              {d.type === "folder" && (
                <button type="button" onClick={onExportFolder}>
                  Export
                </button>
              )}
              <div className="fd-more-wrap">
                <button type="button" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((v) => !v)} className="fd-more-btn">
                  More <ChevronIcon dir="down" size={11} className="dropdown-indicator" />
                </button>
                {more && (
                  <div className="doc-menu fd-more" role="menu" aria-label="More actions">
                    <button type="button" role="menuitem" onClick={() => (setMore(false), onRename())}>
                      Rename…
                    </button>
                    {(isFile(item) || d.type === "docs" || d.type === "sheets") && (
                      <button type="button" role="menuitem" onClick={() => (setMore(false), onDuplicate())}>
                        Make a copy
                      </button>
                    )}
                    <button type="button" role="menuitem" onClick={() => (setMore(false), onToggleMove())}>
                      Move to…
                    </button>
                    {isFile(item) && workspaceFileType(d.name) && (
                      <button type="button" role="menuitem" onClick={() => (setMore(false), onOpenAsCopy())}>
                        {workspaceFileType(d.name) === "sheets" ? "Open as a copy in Sheets" : "Open as a copy in Docs"}
                      </button>
                    )}
                    {used && (
                      <button type="button" role="menuitem" className="danger" onClick={() => (setMore(false), onDeleteForever(true))}>
                        Delete permanently (free space)
                      </button>
                    )}
                    <div className="doc-menu-sep" />
                    <button type="button" role="menuitem" className="danger" onClick={() => (setMore(false), onTrash())}>
                      Move to Trash…
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
