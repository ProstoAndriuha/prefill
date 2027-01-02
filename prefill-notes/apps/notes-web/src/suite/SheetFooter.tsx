import { col } from "./grid";
import { formatNumericCount } from "./sheet-stats";
import { address } from "./viz";
import { FMT, MOD_KEY } from "./sheet-format";
import type { SheetEditorContext } from "./sheet-context";

export function SheetFooter({ ctx }: { ctx: SheetEditorContext }) {
  const { phone, notice, setShortcutsOpen, mobileView, formatOpen, setFormatOpen, openVisualize, sel, font, alignment, numFmt, selCols, selRows, summary, stats, selectionHint, fmtNum, applyStyle, clearFormatting, currentFontSize, menuBtn } = ctx;
  return (
    <>

<div className="sheet-stats" role="status" aria-live="off">
        <span className="font-mono">{sel ? address(sel) : "—"}</span>
        {sel?.single ? (
          <span className="truncate">{sel.cells[0]?.text || "Empty cell"}</span>
        ) : (
          <span>{selRows}×{selCols}{selCols > 1 || selRows > 1 ? " selected" : ""}</span>
        )}
        {stats ? (
          <span className="sheet-stats-nums">
            <span><b>Sum</b> {fmtNum(stats.sum)}</span>
            <span><b>Avg</b> {fmtNum(stats.avg)}</span>
            <span><b>Median</b> {fmtNum(stats.median)}</span>
            <span><b>Numeric</b> {formatNumericCount(stats.count, selRows * selCols)}</span>
            <span><b>Min</b> {fmtNum(stats.min)}</span>
            <span><b>Max</b> {fmtNum(stats.max)}</span>
          </span>
        ) : (
          <span className="sheet-stats-hint">{selectionHint || "Select cells to see sum, average, median, count, min and max"}</span>
        )}
        <span className="sheet-toast" role="status" aria-live="polite">
          {notice}
        </span>
        {!phone && (
          <button
            type="button"
            className="sheet-stats-kbd"
            title={`Keyboard shortcuts (${MOD_KEY}/)`}
            onClick={() => setShortcutsOpen(true)}
          >
            {MOD_KEY}/ Shortcuts
          </button>
        )}
      </div>
{phone && mobileView === "grid" && (
        <div className="sheet-bottom-panel" aria-label="Cell actions">
          <button type="button" className="sheet-bottom-format" aria-expanded={formatOpen} onClick={() => setFormatOpen((v) => !v)}>
            <b>{sel?.single ? `${col(sel.left - 1)}${sel.top}` : sel ? `${selRows}×${selCols}` : "Cell"}</b>
            <span>{formatOpen ? "Done" : "Format"}</span>
          </button>
          <span className="sheet-bottom-summary font-mono" data-range={(!sel?.single && (stats || selectionHint)) ? true : undefined} data-incomplete={summary === "too-large" || undefined}>
            {sel?.single ? sel.cells[0]?.text || "Empty cell" : stats ? (
              <>
                <span>Numeric {formatNumericCount(stats.count, selRows * selCols)}</span>
                <span>Sum {fmtNum(stats.sum)}</span>
                <span>Avg {fmtNum(stats.avg)}</span>
                <span>Median {fmtNum(stats.median)}</span>
              </>
            ) : selectionHint}
          </span>
          {menuBtn("file", "File")}
          {menuBtn("insert", "Insert")}
          {menuBtn("data", "Data")}
          {menuBtn("view", "View")}
          {formatOpen && (
            <div className="sheet-bottom-sheet" role="group" aria-label="Formatting">
              <div className="sheet-bottom-row">
                <select aria-label="Cell font size" value={String(currentFontSize)} onChange={(e) => applyStyle("font.size", e.target.value)}>
                  {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36].map((n) => <option key={n} value={n}>{n} pt</option>)}
                </select>
                <button type="button" onClick={() => applyStyle("alignment.wrap_text", String(!alignment?.wrap_text))} aria-pressed={!!alignment?.wrap_text}>
                  Wrap
                </button>
                <button type="button" onClick={clearFormatting}>
                  Clear fmt
                </button>
              </div>
              <div className="sheet-bottom-row">
                <button type="button" aria-pressed={!!font?.b} onClick={() => applyStyle("font.b", String(!font?.b))}>
                  <b>Bold</b>
                </button>
                <button type="button" aria-pressed={!!font?.i} onClick={() => applyStyle("font.i", String(!font?.i))}>
                  <i>Italic</i>
                </button>
                <button type="button" aria-pressed={!!font?.u} onClick={() => applyStyle("font.u", String(!font?.u))}>
                  <u>Underline</u>
                </button>
                <button type="button" aria-pressed={!!font?.strike} onClick={() => applyStyle("font.strike", String(!font?.strike))}>
                  <s>Strike</s>
                </button>
              </div>
              <div className="sheet-bottom-row">
                <button type="button" aria-pressed={alignment?.horizontal === "left"} onClick={() => applyStyle("alignment.horizontal", "left")}>
                  Left
                </button>
                <button type="button" aria-pressed={alignment?.horizontal === "center"} onClick={() => applyStyle("alignment.horizontal", "center")}>
                  Center
                </button>
                <button type="button" aria-pressed={alignment?.horizontal === "right"} onClick={() => applyStyle("alignment.horizontal", "right")}>
                  Right
                </button>
                <button type="button" aria-pressed={numFmt === FMT.currency} onClick={() => applyStyle("num_fmt", FMT.currency)}>
                  $
                </button>
                <button type="button" aria-pressed={numFmt === FMT.percent} onClick={() => applyStyle("num_fmt", FMT.percent)}>
                  %
                </button>
                <button type="button" onClick={() => { setFormatOpen(false); openVisualize(); }}>
                  ▥
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
