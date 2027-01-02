import { ChevronIcon } from "./bits";
import { SheetIcon } from "./SheetIcons";
import { TablePopover } from "./SheetDialogs";
import { MOD_KEY, SHIFT_MOD_KEY } from "./sheet-format";
import { AlignGlyph } from "./sheet-ui";
import type { SheetEditorContext } from "./sheet-context";

export function SheetAlignmentTools({ ctx }: { ctx: SheetEditorContext }) {
  const { setMenu, popover, setPopover, setLinkDialogOpen, cfOpen, setCfOpen, focusSheet, alignment, activeHAlign, activeVAlign, applyStyle, clearFormatting, tableTarget, tableRangeLabel, handleConvertTable, handleCreateBlankTable, handleAlternatingOnly, handleRemoveTableFormatting, activeLink, togglePopover } = ctx;
  return (
    <>

<div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn" aria-label="Horizontal alignment" title={`Horizontal alignment (${activeHAlign})`} aria-haspopup="menu" aria-expanded={popover === "hAlign"} onClick={() => togglePopover("hAlign")}>
              <AlignGlyph kind={activeHAlign} />
              <ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "hAlign" && (
              <div className="sheet-pop sheet-pop-list" role="menu" aria-label="Horizontal alignment">
                <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "left"} onClick={() => { applyStyle("alignment.horizontal", "left"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="left" />Left</span>
                  <span className="sheet-pop-hint">{SHIFT_MOD_KEY}L</span>
                </button>
                <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "center"} onClick={() => { applyStyle("alignment.horizontal", "center"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="center" />Center</span>
                  <span className="sheet-pop-hint">{SHIFT_MOD_KEY}E</span>
                </button>
                <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "right"} onClick={() => { applyStyle("alignment.horizontal", "right"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="right" />Right</span>
                  <span className="sheet-pop-hint">{SHIFT_MOD_KEY}R</span>
                </button>
              </div>
            )}
          </div>
<div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn" aria-label="Vertical alignment" title={`Vertical alignment (${activeVAlign})`} aria-haspopup="menu" aria-expanded={popover === "vAlign"} onClick={() => togglePopover("vAlign")}>
              <AlignGlyph kind={activeVAlign} />
              <ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "vAlign" && (
              <div className="sheet-pop sheet-pop-list" role="menu" aria-label="Vertical alignment">
                <button type="button" role="menuitemradio" aria-checked={alignment?.vertical === "top"} onClick={() => { applyStyle("alignment.vertical", "top"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="top" />Top</span>
                </button>
                <button type="button" role="menuitemradio" aria-checked={alignment?.vertical === "center"} onClick={() => { applyStyle("alignment.vertical", "center"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="middle" />Middle</span>
                </button>
                <button type="button" role="menuitemradio" aria-checked={alignment?.vertical === "bottom"} onClick={() => { applyStyle("alignment.vertical", "bottom"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="bottom" />Bottom</span>
                </button>
              </div>
            )}
          </div>
<button
            type="button"
            className="sheet-ico"
            aria-label="Wrap text"
            title="Wrap text"
            aria-pressed={!!alignment?.wrap_text}
            onClick={() => { applyStyle("alignment.wrap_text", String(!alignment?.wrap_text)); focusSheet(); }}
          >
            <SheetIcon name="wrap" />
          </button>
<button
            type="button"
            className="sheet-ico"
            aria-label="Clear formatting"
            title={`Clear formatting (${MOD_KEY}\\)`}
            onClick={() => { clearFormatting(); focusSheet(); }}
          >
            <SheetIcon name="clearFmt" />
          </button>
<span className="doc-sep" />
<div className="sheet-pop-wrap">
            <button
              type="button"
              className="sheet-tool-btn"
              aria-label="Table"
              title={`Insert or convert to Table (${SHIFT_MOD_KEY}T)`}
              aria-haspopup="dialog"
              aria-expanded={popover === "table"}
              onClick={() => togglePopover("table")}
            >
              <SheetIcon name="table" /><ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "table" && (
              <TablePopover
                targetRangeLabel={tableRangeLabel}
                hasData={tableTarget.hasData}
                onConvert={handleConvertTable}
                onCreateBlank={handleCreateBlankTable}
                onAlternatingOnly={handleAlternatingOnly}
                onRemoveFormatting={handleRemoveTableFormatting}
                onClose={() => { setPopover(null); focusSheet(); }}
              />
            )}
          </div>
<button
            type="button"
            className="sheet-ico"
            aria-label="Insert link"
            title={`Insert / edit link (${MOD_KEY}K)`}
            aria-pressed={!!activeLink}
            onClick={() => { setMenu(null); setPopover(null); setLinkDialogOpen(true); }}
          >
            <SheetIcon name="link" />
          </button>
<button
            type="button"
            className="sheet-ico"
            aria-label="Conditional formatting"
            title="Conditional formatting"
            aria-pressed={cfOpen}
            onClick={() => { setMenu(null); setPopover(null); setCfOpen((v) => !v); }}
          >
            <SheetIcon name="condFmt" />
          </button>
    </>
  );
}
