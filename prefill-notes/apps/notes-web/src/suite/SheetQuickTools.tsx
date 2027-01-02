import { ChevronIcon } from "./bits";
import { SheetIcon } from "./SheetIcons";
import { stepNumberFormatDecimals } from "./sheets-find";
import { NUMBER_FORMATS, FMT, FONT_FAMILIES, MOD_KEY, SHIFT_MOD_KEY } from "./sheet-format";
import type { SheetEditorContext } from "./sheet-context";

export function SheetQuickTools({ ctx }: { ctx: SheetEditorContext }) {
  const {
    popover,
    setPopover,
    painterStyle,
    focusSheet,
    font,
    numFmt,
    canUndo,
    canRedo,
    applyStyle,
    doUndo,
    doRedo,
    toggleFormatPainter,
    currentFontSize,
    currentFontFamily,
    bumpFontSize,
    togglePopover,
  } = ctx;

  const activeFont = FONT_FAMILIES.includes(currentFontFamily as (typeof FONT_FAMILIES)[number])
    ? currentFontFamily
    : "Arial";

  return (
    <>
      <button type="button" className="sheet-ico" aria-label="Undo" title={`Undo (${MOD_KEY}Z)`} disabled={!canUndo} onClick={doUndo}>
        <SheetIcon name="undo" />
      </button>
      <button type="button" className="sheet-ico" aria-label="Redo" title={`Redo (${SHIFT_MOD_KEY}Z)`} disabled={!canRedo} onClick={doRedo}>
        <SheetIcon name="redo" />
      </button>
      <button type="button" className="sheet-ico" aria-label="Print" title="Print / Export PDF" onClick={() => window.print()}>
        <SheetIcon name="print" />
      </button>
      <button
        type="button"
        className="sheet-ico"
        aria-label="Format painter"
        title="Copy formatting from active cell"
        aria-pressed={!!painterStyle}
        onClick={toggleFormatPainter}
      >
        <SheetIcon name="painter" />
      </button>
      <span className="doc-sep" />
      <button
        type="button"
        className="sheet-tool-btn sheet-tool-fmt"
        aria-label="Currency format"
        title={`Format as currency (${SHIFT_MOD_KEY}4)`}
        aria-pressed={numFmt === FMT.currency}
        onClick={() => {
          applyStyle("num_fmt", FMT.currency);
          focusSheet();
        }}
      >
        $
      </button>
      <button
        type="button"
        className="sheet-tool-btn sheet-tool-fmt"
        aria-label="Percent format"
        title={`Format as percent (${SHIFT_MOD_KEY}5)`}
        aria-pressed={numFmt === FMT.percent}
        onClick={() => {
          applyStyle("num_fmt", FMT.percent);
          focusSheet();
        }}
      >
        %
      </button>
      <button
        type="button"
        className="sheet-ico"
        aria-label="Decrease decimal places"
        title="Decrease decimal places"
        onClick={() => {
          applyStyle("num_fmt", stepNumberFormatDecimals(numFmt, -1));
          focusSheet();
        }}
      >
        <SheetIcon name="decDecimal" />
      </button>
      <button
        type="button"
        className="sheet-ico"
        aria-label="Increase decimal places"
        title="Increase decimal places"
        onClick={() => {
          applyStyle("num_fmt", stepNumberFormatDecimals(numFmt, 1));
          focusSheet();
        }}
      >
        <SheetIcon name="incDecimal" />
      </button>
      <div className="sheet-pop-wrap">
        <button
          type="button"
          className="sheet-tool-btn sheet-tool-fmt"
          aria-label="More number formats"
          title="More number formats"
          aria-haspopup="true"
          aria-expanded={popover === "numFmt"}
          onClick={() => togglePopover("numFmt")}
        >
          123<ChevronIcon dir="down" size={9} className="sheet-tool-caret" />
        </button>
        {popover === "numFmt" && (
          <div className="sheet-pop sheet-pop-list" role="menu" aria-label="Number formats">
            {NUMBER_FORMATS.map((nf) => (
              <button
                key={nf.id}
                type="button"
                role="menuitemradio"
                aria-checked={numFmt === nf.fmt}
                onClick={() => {
                  applyStyle("num_fmt", nf.fmt);
                  setPopover(null);
                  focusSheet();
                }}
              >
                <span>{nf.label}</span>
                <span className="sheet-pop-hint">{nf.sample}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <span className="doc-sep" />
      <div className="sheet-font-wrap">
        <select
          className="sheet-font-family"
          aria-label="Font family"
          title="Font family"
          value={activeFont}
          onChange={(e) => {
            applyStyle("font.name", e.target.value);
            focusSheet();
          }}
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f}
            </option>
          ))}
        </select>
        <ChevronIcon dir="down" size={9} className="sheet-font-caret" />
      </div>
      <span className="doc-sep" />
      <div className="sheet-font-stepper" role="group" aria-label="Font size">
        <button
          type="button"
          aria-label="Decrease font size"
          title={`Decrease font size (${SHIFT_MOD_KEY},)`}
          onClick={() => bumpFontSize(-1)}
        >
          −
        </button>
        <select
          aria-label="Cell font size"
          value={String(currentFontSize)}
          onChange={(e) => {
            applyStyle("font.size", e.target.value);
            focusSheet();
          }}
        >
          {[6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Increase font size"
          title={`Increase font size (${SHIFT_MOD_KEY}.)`}
          onClick={() => bumpFontSize(1)}
        >
          +
        </button>
      </div>
      <span className="doc-sep" />
      <button
        type="button"
        className="sheet-ico"
        aria-label="Bold"
        title={`Bold (${MOD_KEY}B)`}
        aria-pressed={!!font?.b}
        onClick={() => {
          applyStyle("font.b", String(!font?.b));
          focusSheet();
        }}
      >
        <SheetIcon name="bold" />
      </button>
      <button
        type="button"
        className="sheet-ico"
        aria-label="Italic"
        title={`Italic (${MOD_KEY}I)`}
        aria-pressed={!!font?.i}
        onClick={() => {
          applyStyle("font.i", String(!font?.i));
          focusSheet();
        }}
      >
        <SheetIcon name="italic" />
      </button>
      <button
        type="button"
        className="sheet-ico"
        aria-label="Underline"
        title={`Underline (${MOD_KEY}U)`}
        aria-pressed={!!font?.u}
        onClick={() => {
          applyStyle("font.u", String(!font?.u));
          focusSheet();
        }}
      >
        <SheetIcon name="underline" />
      </button>
      <button
        type="button"
        className="sheet-ico"
        aria-label="Strikethrough"
        title={`Strikethrough (${SHIFT_MOD_KEY}X)`}
        aria-pressed={!!font?.strike}
        onClick={() => {
          applyStyle("font.strike", String(!font?.strike));
          focusSheet();
        }}
      >
        <SheetIcon name="strike" />
      </button>
    </>
  );
}
