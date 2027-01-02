import { col } from "./grid";
import { MOD_KEY, SHIFT_MOD_KEY } from "./sheet-format";
import { CtxIcon } from "./SheetContextIcon";
import { SheetIcon } from "./SheetIcons";
import { ChevronIcon } from "./bits";
import type { SheetContextMenuModel } from "./useSheetContextMenu";

export function SheetContextActions({ m }: { m: SheetContextMenuModel }) {
  const { openSub, setOpenSub, close, bottomRow, rightCol } = m;
  const { model, repaint, commit, setPopover, setLinkDialogOpen, setCfOpen, setSplitOpen, clearContents, clearFormatting, doFillDown, doFillRight, doSortInPlace, doRemoveDuplicates, doTrimWhitespace, doTranspose, doAutoFit, applyMerge, openVisualize, setFreezeRows, setFreezeCols, sheetIndex } = m.ctx;
  return (
    <>
      {/* Clear & Fill */}
      <button type="button" role="menuitem" onClick={() => { clearContents(); close(); }}>
        <span className="sheet-ctx-ico"><CtxIcon kind="trash" /></span>
        <span className="sheet-ctx-label">Clear contents</span>
        <span className="sheet-ctx-kbd">Del</span>
      </button>
      <button type="button" role="menuitem" onClick={() => { clearFormatting(); close(); }}>
        <span className="sheet-ctx-ico"><SheetIcon name="clearFmt" size={15} /></span>
        <span className="sheet-ctx-label">Clear formatting</span>
        <span className="sheet-ctx-kbd">{MOD_KEY}\</span>
      </button>

      <div className="sheet-ctx-sep" />

      {/* Tables, Links & Conditional Formatting */}
      <button type="button" role="menuitem" onClick={() => { close(false); setPopover("table"); }}>
        <span className="sheet-ctx-ico"><SheetIcon name="table" size={15} /></span>
        <span className="sheet-ctx-label">Convert to table…</span>
        <span className="sheet-ctx-kbd">{SHIFT_MOD_KEY}T</span>
      </button>
      <button type="button" role="menuitem" onClick={() => { close(false); setLinkDialogOpen(true); }}>
        <span className="sheet-ctx-ico"><SheetIcon name="link" size={15} /></span>
        <span className="sheet-ctx-label">Insert / edit link…</span>
        <span className="sheet-ctx-kbd">{MOD_KEY}K</span>
      </button>
      <button type="button" role="menuitem" onClick={() => { close(false); setCfOpen(true); }}>
        <span className="sheet-ctx-ico"><SheetIcon name="condFmt" size={15} /></span>
        <span className="sheet-ctx-label">Conditional formatting…</span>
      </button>

      <div className="sheet-ctx-sep" />

      {/* Sort */}
      <button type="button" role="menuitem" onClick={() => { doSortInPlace(true); close(); }}>
        <span className="sheet-ctx-ico"><CtxIcon kind="sortAsc" /></span>
        <span className="sheet-ctx-label">Sort range A → Z</span>
      </button>
      <button type="button" role="menuitem" onClick={() => { doSortInPlace(false); close(); }}>
        <span className="sheet-ctx-ico"><CtxIcon kind="sortDesc" /></span>
        <span className="sheet-ctx-label">Sort range Z → A</span>
      </button>

      {/* Freeze submenu */}
      <div
        className="sheet-ctx-sub-wrap"
        onMouseEnter={() => setOpenSub("freeze")}
        onMouseLeave={() => setOpenSub((s) => (s === "freeze" ? null : s))}
      >
        <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={openSub === "freeze"} onClick={() => setOpenSub((s) => (s === "freeze" ? null : "freeze"))}>
          <span className="sheet-ctx-ico"><CtxIcon kind="freeze" /></span>
          <span className="sheet-ctx-label">Freeze</span>
          <ChevronIcon dir="right" size={11} className="sheet-ctx-arrow" />
        </button>
        {openSub === "freeze" && (
          <div className="sheet-ctx-submenu" role="menu">
            <button type="button" role="menuitem" onClick={() => { setFreezeRows(bottomRow); close(); }}>
              <span className="sheet-ctx-label">Up to row {bottomRow}</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { setFreezeCols(rightCol); close(); }}>
              <span className="sheet-ctx-label">Up to column {col(rightCol - 1)}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                model.setFrozenRowsCount(sheetIndex, 0);
                model.setFrozenColumnsCount(sheetIndex, 0);
                repaint();
                commit();
                close();
              }}
            >
              <span className="sheet-ctx-label">Unfreeze all</span>
            </button>
          </div>
        )}
      </div>

      {/* More cell actions submenu */}
      <div
        className="sheet-ctx-sub-wrap"
        onMouseEnter={() => setOpenSub("more")}
        onMouseLeave={() => setOpenSub((s) => (s === "more" ? null : s))}
      >
        <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={openSub === "more"} onClick={() => setOpenSub((s) => (s === "more" ? null : "more"))}>
          <span className="sheet-ctx-ico"><CtxIcon kind="more" /></span>
          <span className="sheet-ctx-label">More cell actions</span>
          <ChevronIcon dir="right" size={11} className="sheet-ctx-arrow" />
        </button>
        {openSub === "more" && (
          <div className="sheet-ctx-submenu" role="menu">
            <button type="button" role="menuitem" onClick={() => { doFillDown(); close(); }}>
              <span className="sheet-ctx-label">Fill down</span>
              <span className="sheet-ctx-kbd">{MOD_KEY}D</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { doFillRight(); close(); }}>
              <span className="sheet-ctx-label">Fill right</span>
              <span className="sheet-ctx-kbd">{MOD_KEY}R</span>
            </button>
            <div className="sheet-ctx-sep" />
            <button type="button" role="menuitem" onClick={() => { applyMerge("all"); close(); }}>
              <span className="sheet-ctx-label">Merge cells</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { applyMerge("unmerge"); close(); }}>
              <span className="sheet-ctx-label">Unmerge cells</span>
            </button>
            <div className="sheet-ctx-sep" />
            <button type="button" role="menuitem" onClick={() => { doRemoveDuplicates(); close(); }}>
              <span className="sheet-ctx-label">Remove duplicates</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { doTrimWhitespace(); close(); }}>
              <span className="sheet-ctx-label">Trim whitespace</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { close(false); setSplitOpen(true); }}>
              <span className="sheet-ctx-label">Split text to columns…</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { doTranspose(); close(); }}>
              <span className="sheet-ctx-label">Transpose selection</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { doAutoFit(); close(); }}>
              <span className="sheet-ctx-label">Auto-fit columns</span>
            </button>
            <div className="sheet-ctx-sep" />
            <button type="button" role="menuitem" onClick={() => { close(false); openVisualize(); }}>
              <span className="sheet-ctx-label">Visualize / Chart…</span>
            </button>
          </div>
        )}
      </div>
    </>
  );
}
