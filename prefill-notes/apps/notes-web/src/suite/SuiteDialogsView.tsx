import { FileContextMenu } from "./FileContextMenu";
import { PhoneEditorMenu } from "./PhoneEditorMenu";

import { PromptDialog, ConfirmDialog, StorageBreakdown } from "./SuiteDialogs";
import { SuitePalette } from "./SuitePalette";
import { FileDialog } from "./FileDialog";
import { format as bookFormat } from "./books/model";
import { handOffTo } from "../cross";
import { exportFolder } from "./export";
import { moveWouldCycle } from "./move";
import { bytes, isFile } from "./storage";
import { Modal } from "./Modal";
import { ShareDialog } from "./ShareDialog";
import { docWords, fmtWhen } from "./bits";
import { workspaceFileType } from "./import-formats";

import type { SuiteModel } from "./useSuiteController";

export function SuiteDialogsView({ model }: { model: SuiteModel }) {
  const {
    me, onOpenSecurity, app, items, bulkMove, setBulkMove, say, move, moving, picker, choose, sharing, setSharing, storageOpen, setStorageOpen, titleOpen, setTitleOpen, palette, setPalette, dialog, ask, finishDialog, current, file, act, edit, change, save, closeFile, usedIn, trash, duplicateItem, deleteForeverBatch, used, limit, create, attach, parents, folders, account, trigger, checkedItems, moveNodes, checkedIds, bulkMoveTo, downloadItem, paletteCommands, paletteOpenItem,
  } = model;
  return (
<>
<FileContextMenu model={model} />
      {bulkMove && (
        <Modal close={() => setBulkMove(false)}>
          <h2>Move {checkedItems.length} items</h2>
          <div className="dialog-actions">
            {["", ...folders.filter((f) => !moveWouldCycle(moveNodes, checkedIds, f.id)).map((f) => f.id)].map((id) => (
              <button type="button" className="choice" key={id || "root"} onClick={() => act(() => bulkMoveTo(id))}>
                My files {id ? "/ " + parents(id).map((p) => p.data.name).join(" / ") : ""}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {palette && <SuitePalette items={items.filter((i) => !i.data.driveTrash)} commands={paletteCommands} onOpenItem={paletteOpenItem} onClose={() => setPalette(false)} />}
      {storageOpen && <Modal close={() => setStorageOpen(false)} label="Account storage"><StorageBreakdown items={items} used={used} limit={limit} onClose={() => setStorageOpen(false)} onPlan={() => account(() => onOpenSecurity("plan"))} /></Modal>}
      <PhoneEditorMenu model={model} />
      {titleOpen && current && (
        <Modal close={() => setTitleOpen(false)} label="Document details">
          <div className="title-sheet">
            <h2>Document</h2>
            <label className="title-sheet-field">
              <span>Name</span>
              <input
                aria-label="Full document name"
                defaultValue={current.data.name}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const v = (e.target as HTMLInputElement).value.trim();
                    if (v && v !== current.data.name) change(current, { ...current.data, name: v });
                    setTitleOpen(false);
                  }
                }}
                id="title-sheet-input"
              />
            </label>
            <p className="title-sheet-loc">
              <b>Location:</b> My files {parents(current.data.parent ?? "").length ? "/ " + parents(current.data.parent ?? "").map((p) => p.data.name).join(" / ") : ""}
            </p>
            <p className="title-sheet-meta">
              {current.data.type === "docs" ? `${docWords(current.data)} words · ${fmtWhen(current.data.updated ?? current.data.created)}` : `Spreadsheet · ${fmtWhen(current.data.updated ?? current.data.created)}`}
            </p>
            <div className="dialog-actions">
              <button
                type="button"
                className="solid"
                onClick={() => {
                  const el = document.getElementById("title-sheet-input") as HTMLInputElement | null;
                  const v = el?.value.trim();
                  if (v && v !== current.data.name) change(current, { ...current.data, name: v });
                  setTitleOpen(false);
                }}
              >
                Rename
              </button>
              <button type="button" onClick={() => setTitleOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}
      {picker && (
        <Modal close={() => choose(false)}>
          <h2>Choose from Drive</h2>
          <button className="solid" onClick={trigger}>
            Upload a file
          </button>
          {items
            .filter((i) => isFile(i) && !i.data.driveTrash)
            .map((i) => (
              <button className="choice" key={i.id} onClick={() => attach(i.id)}>
                {i.data.name}
              </button>
            ))}
        </Modal>
      )}
      {file && (
        <FileDialog
          key={file.id}
          item={file}
          items={items}
          usedIn={usedIn(file)}
          parents={parents}
          move={move}
          onToggleMove={() => moving(!move)}
          onClose={closeFile}
          onShare={() => {
            const id = file.id;
            closeFile();
            setSharing(id);
          }}
          onSave={(next) => act(async () => { await save(next); closeFile(); })}
          onRename={async () => {
            const name = (await ask("Rename", file.data.name, "Rename"))?.trim();
            if (name) act(() => save({ ...file, data: { ...file.data, name } }));
          }}
          onDuplicate={() => act(async () => { await duplicateItem(file); closeFile(); })}
          onExportFolder={() => act(() => exportFolder(items, file.id, say))}
          onDownload={() => act(() => downloadItem(file))}
          onOpenAsCopy={() =>
            act(async () => {
              if ((file.data.size ?? 0) > 10 * 1024 * 1024) throw Error("Import limit is 10 MB.");
              const data = await bytes(file);
              if (data.length > 10 * 1024 * 1024) throw Error("Import limit is 10 MB.");
              const type = workspaceFileType(file.data.name);
              if (!type) throw Error("This file cannot be opened as a document or spreadsheet.");
              await create(type, new File([data as BlobPart], file.data.name));
            })
          }
          onSwitchDoc={(appId, id) => {
            closeFile();
            if (appId === app) {
              const it = items.find((x) => x.id === id);
              if (it) void edit(it);
            } else void handOffTo(appId as "docs" | "sheets", "/" + appId + "/#" + id);
          }}
          onTrash={() => act(() => trash(file))}
          onRestore={() => act(() => trash(file, false))}
          onDeleteForever={(askFirst) =>
            act(() =>
              deleteForeverBatch(
                [file],
                askFirst
                  ? "Permanently delete " + file.data.name + " everywhere? " + (bookFormat(file) ? "Reading notes will also be deleted. " : "") + "This cannot be undone."
                  : undefined,
              ),
            )
          }
          onMoveTo={(target) => act(async () => { await save({ ...file, data: { ...file.data, parent: target } }); closeFile(); })}
          used={used > limit}
        />
      )}
      {dialog?.kind === "prompt" && <PromptDialog title={dialog.title} initial={dialog.initial} confirmLabel={dialog.confirmLabel} onDone={finishDialog} />}
      {dialog?.kind === "confirm" && <ConfirmDialog message={dialog.message} confirmLabel={dialog.confirmLabel} onDone={finishDialog} />}
      {(() => {
        const shared = items.find((i) => i.id === sharing);
        return shared ? <ShareDialog item={shared} me={me} items={items} onClose={() => setSharing("")} /> : null;
      })()}
</>
  );
}
