import { Visualize } from "./SheetVisualize";
import { ConditionalFormatPanel, GoToBar, LinkDialog, ShortcutsModal, SplitColumnsDialog } from "./SheetDialogs";
import { SheetContextMenu } from "./SheetContextMenu";
import { col } from "./grid";
import { address } from "./viz";
import { Canvas } from "./sheet-canvas";
import { MobileRecords, MobileForm } from "./sheet-mobile";
import type { SheetEditorContext } from "./sheet-context";

export function SheetStage({ ctx }: { ctx: SheetEditorContext }) {
  const {
    model, modelKey, redraw, recordVersion, setRecordVersion,
    linkDialogOpen, setLinkDialogOpen, cfOpen, setCfOpen, gotoOpen,
    setGotoOpen, splitOpen, setSplitOpen, shortcutsOpen, setShortcutsOpen,
    painterStyle, setPainterStyle, viz, setViz, mobileView,
    findOpen, findExpanded, setFindExpanded, findQuery, setFindQuery,
    findReplace, setFindReplace, findOpts, setFindOpts, findMatches,
    findIndex, findInputRef, assist, setAssist, stage,
    repaint, focusSheet, flash, commit, closeFind,
    doSplitColumns, doJumpToRef, doSaveLink, doRemoveLink, sel,
    sheetIndex, sheetNames, findNext, doReplaceCurrent, doReplaceAll,
    activeLink, activeCellText,
  } = ctx;
  return (
    <>
<div ref={stage} className="sheet-stage" data-view={mobileView} data-painter={painterStyle ? "true" : undefined}>
        <Canvas key={modelKey} model={model} redraw={redraw} />
        <SheetContextMenu ctx={ctx} />
        {painterStyle && (
          <div className="sheet-painter-banner" role="status">
            <span>Format painter active — click or drag cells</span>
            <button type="button" onClick={() => setPainterStyle(null)}>Cancel</button>
          </div>
        )}
        {findOpen && (
          <div className="sheet-find" role="dialog" aria-label="Find and Replace">
            <div className="sheet-find-row">
              <input
                ref={findInputRef}
                type="text"
                aria-label="Find text"
                placeholder="Find in sheet…"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") { e.preventDefault(); closeFind(); }
                  if (e.key === "Enter") findNext(e.shiftKey ? -1 : 1);
                }}
              />
              <span className="sheet-find-count">
                {findQuery ? (findMatches.length ? `${findIndex + 1} of ${findMatches.length}` : "No matches") : ""}
              </span>
              <button type="button" className="sheet-find-ico" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={!findMatches.length} onClick={() => findNext(-1)}>
                ↑
              </button>
              <button type="button" className="sheet-find-ico" aria-label="Next match" title="Next (Enter)" disabled={!findMatches.length} onClick={() => findNext(1)}>
                ↓
              </button>
              <button type="button" className="sheet-find-ico" aria-label="Close Find" onClick={closeFind}>
                ×
              </button>
            </div>
            {findExpanded && (
              <div className="sheet-find-row">
                <input
                  type="text"
                  aria-label="Replace with"
                  placeholder="Replace with…"
                  value={findReplace}
                  onChange={(e) => setFindReplace(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") { e.preventDefault(); closeFind(); }
                    if (e.key === "Enter") doReplaceCurrent();
                  }}
                />
              </div>
            )}
            <div className="sheet-find-opts">
              <select
                aria-label="Search scope"
                value={findOpts.scope}
                onChange={(e) => setFindOpts((o) => ({ ...o, scope: e.target.value as "sheet" | "all" }))}
              >
                <option value="sheet">This sheet</option>
                <option value="all">All sheets</option>
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={findOpts.matchCase}
                  onChange={(e) => setFindOpts((o) => ({ ...o, matchCase: e.target.checked }))}
                />
                Case
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={findOpts.matchEntireCell}
                  onChange={(e) => setFindOpts((o) => ({ ...o, matchEntireCell: e.target.checked }))}
                />
                Entire cell
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={findOpts.searchFormulas}
                  onChange={(e) => setFindOpts((o) => ({ ...o, searchFormulas: e.target.checked }))}
                />
                Formulas
              </label>
            </div>
            <div className="sheet-find-actions">
              {findExpanded ? (
                <>
                  <button type="button" disabled={!findMatches.length} onClick={doReplaceCurrent}>
                    Replace
                  </button>
                  <button type="button" className="primary" disabled={!findMatches.length} onClick={doReplaceAll}>
                    Replace all
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setFindExpanded(true)}>
                  Replace…
                </button>
              )}
              {findMatches[findIndex] && findOpts.scope === "all" && (
                <span className="ml-auto font-mono text-[10.5px] text-muted">
                  {findMatches[findIndex].sheetName}!{findMatches[findIndex].address}
                </span>
              )}
            </div>
          </div>
        )}
        {mobileView === "records" && <MobileRecords model={model} tick={recordVersion + redraw} onChanged={() => { commit(); setRecordVersion((t) => t + 1); }} />}
        {mobileView === "form" && <MobileForm model={model} tick={recordVersion + redraw} onChanged={() => { commit(); setRecordVersion((t) => t + 1); }} />}
        {assist && (
          <div className="formula-assist" role="status" aria-live="polite">
            <button type="button" className="formula-assist-close" aria-label="Dismiss formula help" onClick={() => setAssist(null)}>
              ×
            </button>
            {assist.info ? (
              <>
                <strong>{assist.fn}</strong>
                <code>{assist.info.syntax}</code>
                <span>{assist.info.about}</span>
                <em>e.g. {assist.info.example}</em>
              </>
            ) : assist.fn ? (
              <>
                <span>
                  <strong>{assist.fn}</strong> isn't in the quick reference. Check the spelling or try a common one:
                </span>
                <span className="formula-names">{assist.names.join(", ")}</span>
              </>
            ) : (
              <>
                <span>Type a formula after = — common functions:</span>
                <span className="formula-names">{assist.names.join(", ")}</span>
              </>
            )}
          </div>
        )}
        {gotoOpen && (
          <GoToBar
            currentAddress={sel ? address(sel) : "A1"}
            onJump={doJumpToRef}
            onClose={() => { setGotoOpen(false); focusSheet(); }}
          />
        )}
        {cfOpen && (
          <ConditionalFormatPanel
            model={model}
            sheetIndex={sheetIndex}
            defaultRange={sel ? address(sel) : "A1:D10"}
            onChanged={(msg) => { repaint(); commit(); flash(msg); }}
            onClose={() => { setCfOpen(false); focusSheet(); }}
          />
        )}
        {linkDialogOpen && (
          <LinkDialog
            cellAddress={sel ? `${col(sel.left - 1)}${sel.top}` : "A1"}
            initialLabel={activeCellText}
            initialLink={activeLink}
            sheetNames={sheetNames}
            onSave={doSaveLink}
            onRemove={doRemoveLink}
            onClose={() => { setLinkDialogOpen(false); focusSheet(); }}
          />
        )}
        {splitOpen && (
          <SplitColumnsDialog
            colIndex={sel?.left ?? 1}
            onSplit={doSplitColumns}
            onClose={() => { setSplitOpen(false); focusSheet(); }}
          />
        )}
        {shortcutsOpen && (
          <ShortcutsModal onClose={() => { setShortcutsOpen(false); focusSheet(); }} />
        )}
        {viz && (
          <Visualize
            sel={viz.sel}
            suggested={viz.suggested}
            onClose={() => setViz(null)}
            onSelectData={() => {
              setViz(null);
              flash("Drag over the numbers you want to chart, then tap Visualize");
            }}
          />
        )}
      </div>
    </>
  );
}
