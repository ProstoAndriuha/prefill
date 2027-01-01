import { ChevronIcon } from "./bits";
import { SheetIcon } from "./SheetIcons";

import { encode } from "./workbook";
import { MOD_KEY, QUICK_FUNCTIONS } from "./sheet-format";
import type { SheetEditorContext } from "./sheet-context";

export function SheetInsertTools({ ctx }: { ctx: SheetEditorContext }) {
  const { model, popover, shortcutsOpen, setShortcutsOpen, setMobileView, findOpen, save, focusSheet, openFind, closeFind, doAutoFit, openVisualize, insertQuickFunction, togglePopover } = ctx;
  return (
    <>

<button
            type="button"
            className="sheet-ico"
            aria-label="Auto-fit columns"
            title="Auto-fit column widths"
            onClick={() => { doAutoFit(); focusSheet(); }}
          >
            <SheetIcon name="autoFit" />
          </button>
<div className="sheet-pop-wrap">
            <button
              type="button"
              className="sheet-tool-btn sheet-tool-fn"
              aria-label="Functions"
              title="Insert function"
              aria-haspopup="menu"
              aria-expanded={popover === "functions"}
              onClick={() => togglePopover("functions")}
            >
              <SheetIcon name="sigma" /><ChevronIcon dir="down" size={9} className="sheet-tool-caret" />
            </button>
            {popover === "functions" && (
              <div className="sheet-pop sheet-pop-list sheet-pop-right" role="menu" aria-label="Quick functions">
                <div className="sheet-pop-label">Insert function</div>
                {QUICK_FUNCTIONS.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    role="menuitem"
                    onClick={() => insertQuickFunction(item.name, item.aggregate)}
                  >
                    <span className="sheet-fn-name">{item.name}</span>
                    <span className="sheet-pop-hint">{item.hint}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
<span className="ml-auto" />
<button
            type="button"
            className="sheet-ico"
            aria-label="Find & Replace"
            title={`Find & Replace (${MOD_KEY}H)`}
            aria-pressed={findOpen}
            onClick={() => (findOpen ? closeFind() : openFind(true))}
          >
            <SheetIcon name="search" />
          </button>
<button
            type="button"
            className="sheet-ico"
            aria-label="Keyboard shortcuts"
            title={`Keyboard shortcuts (${MOD_KEY}/)`}
            aria-pressed={shortcutsOpen}
            onClick={() => setShortcutsOpen((v) => !v)}
          >
            <SheetIcon name="keyboard" />
          </button>
<button type="button" className="sheet-menu-btn" onClick={() => { setMobileView("grid"); save.current(encode(model)); }} hidden>
            Save
          </button>
<button type="button" className="sheet-menu-btn sheet-viz-btn" onClick={openVisualize} title="Preview the selected range as a chart or dashboard">
            <SheetIcon name="chart" size={14} /> Visualize
          </button>
    </>
  );
}
