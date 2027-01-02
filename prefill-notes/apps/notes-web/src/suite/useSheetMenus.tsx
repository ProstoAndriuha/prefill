

import { col } from "./grid";

import { NUMBER_FORMATS, MOD_KEY, SHIFT_MOD_KEY } from "./sheet-format";
import { formulaHelp } from "./sheet-ui";
import type { SheetMenuInput } from "./sheet-context";

export function useSheetMenus(ctx: SheetMenuInput) {
  const {
    model, menu, setMenu, popover, setPopover, setLinkDialogOpen, setCfOpen, setGotoOpen,
    setSplitOpen, setShortcutsOpen, sortHasHeader, setSortHasHeader, mobileView,
    setMobileView, fit, setFormatOpen, setAssist, save, importInput, repaint, flash,
    encodeStable, commit, openFind, insertTodayDate, pasteValuesOnly, insertCurrentTime,
    doFillDown, doFillRight, doAutoFit, doRemoveDuplicates, doTrimWhitespace, doTranspose,
    exportFile, doView, doSortInPlace, openVisualize, addSheet, sel, font, alignment,
    numFmt, sheetIndex, gridLines, frozenRows, frozenCols, canUndo, canRedo, selCols,
    selRows, applyStyle, applyMerge, doUndo, doRedo, clearFormatting, clearContents,
    toggleFit, setFreezeRows, setFreezeCols, duplicateCurrentSheet, hideSelectedRows,
    hideSelectedCols,
  } = ctx;
  const activeLink = (() => {
    try {
      const v = model.getSelectedView();
      return model.getCellLink(v.sheet, v.row, v.column);
    } catch {
      return undefined;
    }
  })();

  const activeCellText = (() => {
    try {
      const v = model.getSelectedView();
      return model.getFormattedCellValue(v.sheet, v.row, v.column);
    } catch {
      return "";
    }
  })();

  const menuBtn = (id: string, label: string) => (
    <div className="sheet-menu-wrap">
      <button
        type="button"
        className="sheet-menu-btn"
        aria-haspopup="menu"
        aria-expanded={menu === id}
        onClick={() => {
          setFormatOpen(false);
          setPopover(null);
          setMenu((m) => (m === id ? null : id));
        }}
      >
        {label}
      </button>
      {menu === id && menus(id)}
    </div>
  );

  const menus = (id: string) =>
    id === "file" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="File">
        <button type="button" role="menuitem" onClick={() => { setMenu(null); importInput.current?.click(); }}>Import CSV, TSV, or XLSX as new sheet…</button>
        <button type="button" role="menuitem" onClick={() => { save.current(encodeStable()); flash("Saved"); setMenu(null); }}>Save now</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Download</div>
        <button type="button" role="menuitem" onClick={() => { exportFile("xlsx"); setMenu(null); }}>Excel (.xlsx)</button>
        <button type="button" role="menuitem" onClick={() => { exportFile("csv"); setMenu(null); }}>CSV (.csv)</button>
        <button type="button" role="menuitem" onClick={() => { exportFile("selection-csv"); setMenu(null); }}>Selection (.csv)</button>
        <button type="button" role="menuitem" onClick={() => { exportFile("png"); setMenu(null); }}>Selection (.png)</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { setMenu(null); window.print(); }}>Print / Export PDF</button>
      </div>
    ) : id === "edit" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Edit">
        <button type="button" role="menuitem" disabled={!canUndo} onClick={doUndo}>
          <span className="sheet-menu-row"><span>Undo</span><span className="sheet-menu-kbd">{MOD_KEY}Z</span></span>
        </button>
        <button type="button" role="menuitem" disabled={!canRedo} onClick={doRedo}>
          <span className="sheet-menu-row"><span>Redo</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY}Z</span></span>
        </button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => openFind(true)}>
          <span className="sheet-menu-row"><span>Find & Replace…</span><span className="sheet-menu-kbd">{MOD_KEY}H</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); setGotoOpen(true); }}>
          <span className="sheet-menu-row"><span>Go to cell / range…</span><span className="sheet-menu-kbd">{MOD_KEY}G</span></span>
        </button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { setMenu(null); doFillDown(); }}>
          <span className="sheet-menu-row"><span>Fill down</span><span className="sheet-menu-kbd">{MOD_KEY}D</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); doFillRight(); }}>
          <span className="sheet-menu-row"><span>Fill right</span><span className="sheet-menu-kbd">{MOD_KEY}R</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); void pasteValuesOnly(); }}>
          <span className="sheet-menu-row"><span>Paste values only</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY}V</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); insertTodayDate(); }}>
          <span className="sheet-menu-row"><span>Insert today's date</span><span className="sheet-menu-kbd">{MOD_KEY};</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); insertCurrentTime(); }}>
          <span className="sheet-menu-row"><span>Insert current time</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY};</span></span>
        </button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={clearContents}>
          <span className="sheet-menu-row"><span>Clear contents</span><span className="sheet-menu-kbd">Del</span></span>
        </button>
        <button type="button" role="menuitem" onClick={clearFormatting}>
          <span className="sheet-menu-row"><span>Clear formatting</span><span className="sheet-menu-kbd">{MOD_KEY}\</span></span>
        </button>
      </div>
    ) : id === "format" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Format">
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.b} onClick={() => applyStyle("font.b", String(!font?.b))}>
          <span className="sheet-menu-row"><span><b>B</b> Bold</span><span className="sheet-menu-kbd">{MOD_KEY}B</span></span>
        </button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.i} onClick={() => applyStyle("font.i", String(!font?.i))}>
          <span className="sheet-menu-row"><span><i>I</i> Italic</span><span className="sheet-menu-kbd">{MOD_KEY}I</span></span>
        </button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.u} onClick={() => applyStyle("font.u", String(!font?.u))}>
          <span className="sheet-menu-row"><span><u>U</u> Underline</span><span className="sheet-menu-kbd">{MOD_KEY}U</span></span>
        </button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.strike} onClick={() => applyStyle("font.strike", String(!font?.strike))}>
          <span className="sheet-menu-row"><span><s>S</s> Strikethrough</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY}X</span></span>
        </button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { setMenu(null); setPopover("table"); }}>
          <span className="sheet-menu-row"><span>Convert to table / Alternating colors…</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY}T</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); setCfOpen(true); }}>
          Conditional formatting…
        </button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!alignment?.wrap_text} onClick={() => applyStyle("alignment.wrap_text", String(!alignment?.wrap_text))}>Wrap text</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Number format</div>
        {NUMBER_FORMATS.slice(0, 6).map((nf) => (
          <button key={nf.id} type="button" role="menuitemradio" aria-checked={numFmt === nf.fmt} onClick={() => applyStyle("num_fmt", nf.fmt)}>
            <span className="sheet-menu-row"><span>{nf.label}</span><span className="sheet-menu-kbd">{nf.sample}</span></span>
          </button>
        ))}
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Alignment</div>
        <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "left"} onClick={() => applyStyle("alignment.horizontal", "left")}>
          <span className="sheet-menu-row"><span>Align left</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY}L</span></span>
        </button>
        <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "center"} onClick={() => applyStyle("alignment.horizontal", "center")}>
          <span className="sheet-menu-row"><span>Align center</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY}E</span></span>
        </button>
        <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "right"} onClick={() => applyStyle("alignment.horizontal", "right")}>
          <span className="sheet-menu-row"><span>Align right</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY}R</span></span>
        </button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => applyMerge("all")}>Merge all</button>
        <button type="button" role="menuitem" onClick={() => applyMerge("unmerge")}>Unmerge</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={clearFormatting}>
          <span className="sheet-menu-row"><span>Clear formatting</span><span className="sheet-menu-kbd">{MOD_KEY}\</span></span>
        </button>
      </div>
    ) : id === "insert" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Insert">
        <button type="button" role="menuitem" onClick={() => { setMenu(null); setPopover("table"); }}>
          <span className="sheet-menu-row"><span>Table…</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY}T</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); setLinkDialogOpen(true); }}>
          <span className="sheet-menu-row"><span>Link…</span><span className="sheet-menu-kbd">{MOD_KEY}K</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { openVisualize(); setMenu(null); }}>Chart / Visualize…</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { try { model.insertRows(sheetIndex, sel?.top ?? 1, 1); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Row above</button>
        <button type="button" role="menuitem" onClick={() => { try { model.insertRows(sheetIndex, (sel?.bottom ?? 1) + 1, 1); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Row below</button>
        <button type="button" role="menuitem" onClick={() => { try { model.insertColumns(sheetIndex, sel?.left ?? 1, 1); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Column left</button>
        <button type="button" role="menuitem" onClick={() => { try { model.insertColumns(sheetIndex, (sel?.right ?? 1) + 1, 1); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Column right</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { try { model.deleteRows(sheetIndex, sel?.top ?? 1, selRows); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>
          Delete {selRows > 1 ? `${selRows} rows` : "row"}
        </button>
        <button type="button" role="menuitem" onClick={() => { try { model.deleteColumns(sheetIndex, sel?.left ?? 1, selCols); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>
          Delete {selCols > 1 ? `${selCols} columns` : "column"}
        </button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { addSheet(); setMenu(null); }}>New sheet</button>
        <button type="button" role="menuitem" onClick={duplicateCurrentSheet}>Duplicate current sheet</button>
      </div>
    ) : id === "data" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Data">
        <div className="doc-menu-label">Sort range in place (active column)</div>
        <label className="sheet-menu-check">
          <input type="checkbox" checked={sortHasHeader} onChange={(e) => setSortHasHeader(e.target.checked)} />
          Data has header row
        </label>
        <button type="button" role="menuitem" onClick={() => { doSortInPlace(true); setMenu(null); }}>Sort range A → Z</button>
        <button type="button" role="menuitem" onClick={() => { doSortInPlace(false); setMenu(null); }}>Sort range Z → A</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Data cleanup & transform</div>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); doRemoveDuplicates(); }}>Remove duplicates</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); doTrimWhitespace(); }}>Trim whitespace</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); setSplitOpen(true); }}>Split text to columns…</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); doTranspose(); }}>Transpose selection</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); doAutoFit(); }}>Auto-fit column widths</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Create a linked sheet</div>
        <button type="button" role="menuitem" onClick={() => { doView("ascending"); setMenu(null); }}>Sorted view A → Z (new sheet)</button>
        <button type="button" role="menuitem" onClick={() => { doView("descending"); setMenu(null); }}>Sorted view Z → A (new sheet)</button>
        <button type="button" role="menuitem" onClick={() => { doView("matching"); setMenu(null); }}>Filtered view by active cell (new sheet)</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { openVisualize(); setMenu(null); }}>Visualize selection…</button>
      </div>
    ) : id === "help" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Help">
        <button type="button" role="menuitem" onClick={() => { setMenu(null); setShortcutsOpen(true); }}>
          <span className="sheet-menu-row"><span>Keyboard shortcuts</span><span className="sheet-menu-kbd">{MOD_KEY}/</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); setAssist(formulaHelp("=")); }}>
          Formula quick reference
        </button>
      </div>
    ) : (
      <div className="doc-menu sheet-menu" role="menu" aria-label="View">
        <div className="doc-menu-label">Freeze panes</div>
        <div className="sheet-menu-sub">
          <button type="button" role="menuitemradio" aria-checked={frozenRows === 0 && frozenCols === 0} onClick={() => { model.setFrozenRowsCount(sheetIndex, 0); model.setFrozenColumnsCount(sheetIndex, 0); repaint(); commit(); setMenu(null); }}>No frozen rows / columns</button>
          <button type="button" role="menuitemradio" aria-checked={frozenRows === 1} onClick={() => setFreezeRows(1)}>1 row</button>
          <button type="button" role="menuitemradio" aria-checked={frozenRows === 2} onClick={() => setFreezeRows(2)}>2 rows</button>
          <button type="button" role="menuitem" onClick={() => setFreezeRows(sel?.bottom ?? 1)}>Up to current row ({sel?.bottom ?? 1})</button>
          <button type="button" role="menuitemradio" aria-checked={frozenCols === 1} onClick={() => setFreezeCols(1)}>1 column</button>
          <button type="button" role="menuitem" onClick={() => setFreezeCols(sel?.right ?? 1)}>Up to current column ({col((sel?.right ?? 1) - 1)})</button>
        </div>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitemcheckbox" aria-checked={gridLines} onClick={() => { try { model.setShowGridLines(sheetIndex, !gridLines); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Show gridlines</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); doAutoFit(); }}>Auto-fit column widths</button>
        <button type="button" role="menuitemcheckbox" aria-checked={fit} onClick={toggleFit}>Fit data to screen</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Rows & columns</div>
        <button type="button" role="menuitem" onClick={() => hideSelectedRows(true)}>Hide selected {selRows > 1 ? "rows" : "row"}</button>
        <button type="button" role="menuitem" onClick={() => hideSelectedRows(false)}>Unhide rows in range</button>
        <button type="button" role="menuitem" onClick={() => hideSelectedCols(true)}>Hide selected {selCols > 1 ? "columns" : "column"}</button>
        <button type="button" role="menuitem" onClick={() => hideSelectedCols(false)}>Unhide columns in range</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Spreadsheet view</div>
        <button type="button" role="menuitemradio" aria-checked={mobileView === "grid"} onClick={() => { setMobileView("grid"); setMenu(null); }}>Grid view</button>
        <button type="button" role="menuitemradio" aria-checked={mobileView === "records"} onClick={() => { setMobileView("records"); setMenu(null); }}>Records (cards)</button>
        <button type="button" role="menuitemradio" aria-checked={mobileView === "form"} onClick={() => { setMobileView("form"); setMenu(null); }}>Form view</button>
      </div>
    );

  const togglePopover = (id: NonNullable<typeof popover>) => {
    setMenu(null);
    setPopover((p) => (p === id ? null : id));
  };
  return { activeLink, activeCellText, menuBtn, menus, togglePopover };
}
