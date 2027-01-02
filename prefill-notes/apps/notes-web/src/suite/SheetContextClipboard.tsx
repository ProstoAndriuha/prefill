import { MOD_KEY, SHIFT_MOD_KEY } from "./sheet-format";
import { CtxIcon } from "./SheetContextIcon";
import { ChevronIcon } from "./bits";
import type { SheetContextMenuModel } from "./useSheetContextMenu";

export function SheetContextClipboard({ m }: { m: SheetContextMenuModel }) {
  const { openSub, setOpenSub, close, copySelection, pasteTransposed } = m;
  const { pasteValuesOnly, toggleFormatPainter, painterStyle } = m.ctx;
  return (
    <>
      {/* Clipboard */}
      <button type="button" role="menuitem" onClick={() => void copySelection(true)}>
        <span className="sheet-ctx-ico"><CtxIcon kind="cut" /></span>
        <span className="sheet-ctx-label">Cut</span>
        <span className="sheet-ctx-kbd">{MOD_KEY}X</span>
      </button>
      <button type="button" role="menuitem" onClick={() => void copySelection(false)}>
        <span className="sheet-ctx-ico"><CtxIcon kind="copy" /></span>
        <span className="sheet-ctx-label">Copy</span>
        <span className="sheet-ctx-kbd">{MOD_KEY}C</span>
      </button>
      <button type="button" role="menuitem" onClick={() => { void pasteValuesOnly(); close(); }}>
        <span className="sheet-ctx-ico"><CtxIcon kind="paste" /></span>
        <span className="sheet-ctx-label">Paste</span>
        <span className="sheet-ctx-kbd">{MOD_KEY}V</span>
      </button>

      {/* Paste special submenu */}
      <div
        className="sheet-ctx-sub-wrap"
        onMouseEnter={() => setOpenSub("paste")}
        onMouseLeave={() => setOpenSub((s) => (s === "paste" ? null : s))}
      >
        <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={openSub === "paste"} onClick={() => setOpenSub((s) => (s === "paste" ? null : "paste"))}>
          <span className="sheet-ctx-ico"><CtxIcon kind="paste" /></span>
          <span className="sheet-ctx-label">Paste special</span>
          <ChevronIcon dir="right" size={11} className="sheet-ctx-arrow" />
        </button>
        {openSub === "paste" && (
          <div className="sheet-ctx-submenu" role="menu">
            <button type="button" role="menuitem" onClick={() => { void pasteValuesOnly(); close(); }}>
              <span className="sheet-ctx-label">Values only</span>
              <span className="sheet-ctx-kbd">{SHIFT_MOD_KEY}V</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { toggleFormatPainter(); close(); }}>
              <span className="sheet-ctx-label">{painterStyle ? "Cancel format painter" : "Copy format (Format painter)"}</span>
            </button>
            <button type="button" role="menuitem" onClick={() => void pasteTransposed()}>
              <span className="sheet-ctx-label">Transposed</span>
            </button>
          </div>
        )}
      </div>

      <div className="sheet-ctx-sep" />

    </>
  );
}
