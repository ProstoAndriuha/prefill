import { ALT_MOD } from "./sheet-context-hit-test";
import { CtxIcon } from "./SheetContextIcon";
import { SheetIcon } from "./SheetIcons";
import type { SheetContextMenuModel } from "./useSheetContextMenu";

export function SheetContextStructure({ m }: { m: SheetContextMenuModel }) {
  const { ctxMenu, close, rowCount, colCount, topRow, bottomRow, leftCol, rightCol, rowLabel, colLabel, rowInsertLabel, colInsertLabel } = m;
  const { model, repaint, commit, flash, doAutoFit, hideSelectedRows, hideSelectedCols, sheetIndex } = m.ctx;
  return (
    <>
      {/* Insert / Delete Rows & Columns */}
      {ctxMenu.target !== "column" && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              try { model.insertRows(sheetIndex, topRow, rowCount); repaint(); commit(); flash(`Inserted ${rowInsertLabel} above`); } catch { /* ignore */ }
              close();
            }}
          >
            <span className="sheet-ctx-ico"><CtxIcon kind="plus" /></span>
            <span className="sheet-ctx-label">Insert {rowInsertLabel} above</span>
            <span className="sheet-ctx-kbd">{ALT_MOD}=</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              try { model.insertRows(sheetIndex, bottomRow + 1, rowCount); repaint(); commit(); flash(`Inserted ${rowInsertLabel} below`); } catch { /* ignore */ }
              close();
            }}
          >
            <span className="sheet-ctx-ico"><CtxIcon kind="plus" /></span>
            <span className="sheet-ctx-label">Insert {rowInsertLabel} below</span>
          </button>
        </>
      )}

      {ctxMenu.target !== "row" && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              try { model.insertColumns(sheetIndex, leftCol, colCount); repaint(); commit(); flash(`Inserted ${colInsertLabel} left`); } catch { /* ignore */ }
              close();
            }}
          >
            <span className="sheet-ctx-ico"><CtxIcon kind="plus" /></span>
            <span className="sheet-ctx-label">Insert {colInsertLabel} left</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              try { model.insertColumns(sheetIndex, rightCol + 1, colCount); repaint(); commit(); flash(`Inserted ${colInsertLabel} right`); } catch { /* ignore */ }
              close();
            }}
          >
            <span className="sheet-ctx-ico"><CtxIcon kind="plus" /></span>
            <span className="sheet-ctx-label">Insert {colInsertLabel} right</span>
          </button>
        </>
      )}

      {ctxMenu.target !== "column" && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            try { model.deleteRows(sheetIndex, topRow, rowCount); repaint(); commit(); flash(`Deleted ${rowLabel}`); } catch { /* ignore */ }
            close();
          }}
        >
          <span className="sheet-ctx-ico"><CtxIcon kind="trash" /></span>
          <span className="sheet-ctx-label">Delete {rowLabel}</span>
          <span className="sheet-ctx-kbd">{ALT_MOD}-</span>
        </button>
      )}

      {ctxMenu.target !== "row" && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            try { model.deleteColumns(sheetIndex, leftCol, colCount); repaint(); commit(); flash(`Deleted ${colLabel}`); } catch { /* ignore */ }
            close();
          }}
        >
          <span className="sheet-ctx-ico"><CtxIcon kind="trash" /></span>
          <span className="sheet-ctx-label">Delete {colLabel}</span>
        </button>
      )}

      {ctxMenu.target === "row" && (
        <>
          <button type="button" role="menuitem" onClick={() => { hideSelectedRows(true); close(); }}>
            <span className="sheet-ctx-ico"><CtxIcon kind="eyeOff" /></span>
            <span className="sheet-ctx-label">Hide {rowLabel}</span>
            <span className="sheet-ctx-kbd">{ALT_MOD}9</span>
          </button>
          <button type="button" role="menuitem" onClick={() => { hideSelectedRows(false); close(); }}>
            <span className="sheet-ctx-ico" />
            <span className="sheet-ctx-label">Unhide rows</span>
          </button>
        </>
      )}

      {ctxMenu.target === "column" && (
        <>
          <button type="button" role="menuitem" onClick={() => { hideSelectedCols(true); close(); }}>
            <span className="sheet-ctx-ico"><CtxIcon kind="eyeOff" /></span>
            <span className="sheet-ctx-label">Hide {colLabel}</span>
            <span className="sheet-ctx-kbd">{ALT_MOD}0</span>
          </button>
          <button type="button" role="menuitem" onClick={() => { hideSelectedCols(false); close(); }}>
            <span className="sheet-ctx-ico" />
            <span className="sheet-ctx-label">Unhide columns</span>
          </button>
          <button type="button" role="menuitem" onClick={() => { doAutoFit(); close(); }}>
            <span className="sheet-ctx-ico"><SheetIcon name="autoFit" size={15} /></span>
            <span className="sheet-ctx-label">Resize {colLabel} to fit</span>
          </button>
        </>
      )}

      <div className="sheet-ctx-sep" />

    </>
  );
}
