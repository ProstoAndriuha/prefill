import { format as bookFormat } from "./books/model";

import { isFile } from "./storage";

import type { SuiteModel } from "./useSuiteController";
export function FileContextMenu({ model }: { model: SuiteModel }) {
 const { pick, moving, fileMenu, setFileMenu, fileMenuRef, setSharing, ask, act, save, trash, duplicateItem, deleteForeverBatch, home, downloadItem, paletteOpenItem, menuFor } = model;
 return (
<>
{fileMenu && menuFor && (
        <div ref={fileMenuRef} className="browser-file-menu" role="menu" aria-label={`Actions for ${menuFor.data.name}`} style={{ left: fileMenu.x, top: fileMenu.y }}
          onKeyDown={(e) => {
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
            buttons[next]?.focus();
          }}>
          {menuFor.data.driveTrash ? (
            <>
              <button role="menuitem" onClick={() => { setFileMenu(null); act(() => trash(menuFor, false)); }}>Restore</button>
              <button
                role="menuitem"
                className="danger"
                onClick={() => {
                  setFileMenu(null);
                  act(() =>
                    deleteForeverBatch(
                      [menuFor],
                      "Permanently delete " + menuFor.data.name + " everywhere? " + (bookFormat(menuFor) ? "Reading notes will also be deleted. " : "") + "This cannot be undone.",
                    ),
                  );
                }}
              >
                Delete permanently
              </button>
              <div className="browser-file-menu-sep" role="separator" />
              <button role="menuitem" onClick={() => { setFileMenu(null); pick(menuFor.id); }}>File details</button>
            </>
          ) : <>
            <button role="menuitem" onClick={() => { setFileMenu(null); if (menuFor.data.type === "folder") home(menuFor.id); else paletteOpenItem(menuFor); }}>Open</button>
            <button role="menuitem" onClick={() => { setFileMenu(null); pick(menuFor.id); }}>Preview / Details</button>
            {(isFile(menuFor) || menuFor.data.type === "docs" || menuFor.data.type === "sheets") && (
              <button role="menuitem" onClick={() => { setFileMenu(null); act(() => downloadItem(menuFor)); }}>Download</button>
            )}
            <button role="menuitem" onClick={() => { setFileMenu(null); act(async () => { const name = (await ask("Rename", menuFor.data.name, "Rename"))?.trim(); if (name) await save({ ...menuFor, data: { ...menuFor.data, name } }); }); }}>Rename…</button>
            {(isFile(menuFor) || menuFor.data.type === "docs" || menuFor.data.type === "sheets") && (
              <button role="menuitem" onClick={() => { setFileMenu(null); act(() => duplicateItem(menuFor)); }}>Make a copy</button>
            )}
            <button role="menuitem" onClick={() => { setFileMenu(null); pick(menuFor.id); moving(true); }}>Move to…</button>
            {(isFile(menuFor) || menuFor.data.type === "docs" || menuFor.data.type === "sheets") && <button role="menuitem" onClick={() => { setFileMenu(null); setSharing(menuFor.id); }}>Share</button>}
            <button role="menuitem" onClick={() => { setFileMenu(null); act(() => save({ ...menuFor, data: { ...menuFor.data, star: !menuFor.data.star } })); }}>{menuFor.data.star ? "Unstar" : "Star"}</button>
            <div className="browser-file-menu-sep" role="separator" />
            <button role="menuitem" className="danger" onClick={() => { setFileMenu(null); act(() => trash(menuFor)); }}>Move to Trash</button>
          </>}
        </div>
      )}
</>
 );
}
