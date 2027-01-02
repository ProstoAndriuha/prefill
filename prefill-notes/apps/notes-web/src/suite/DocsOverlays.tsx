import { DocFind } from "./DocFind";
import { deleteColumn, deleteRow } from "./docs-table";
import { ChevronIcon } from "./bits";



import { ToolSvg, HIGHLIGHT_SWATCHES } from "./docs-ui";
import type { DocsController } from "./docs-controller-types";
export function DocsOverlays({ c }: { c: DocsController }) {
  const { link, setLink, linkError, setLinkError, linkPopPos, tableBarPos, copiedHref, linkPopRef, tableBarRef, menu, finding, setFinding, focus, setFocus, linkViewVisible, tableBarVisible, chain, currentLinkHref, tableBorderStyle, cellFill, openLink, closeLinkEditor, applyLink, copyLink, setCellFill, toggleTableBorders, pickMenu, editor } = c;
  return (<>
        {/* Floating Contextual Table Toolbar (zero layout shift) */}
        {tableBarVisible && (
          <div
            ref={tableBarRef}
            className="doc-table-bar"
            role="toolbar"
            aria-label="Table tools"
            style={
              tableBarPos
                ? { top: tableBarPos.top, left: tableBarPos.left, maxWidth: tableBarPos.maxWidth }
                : { top: -9999, left: -9999, visibility: "hidden", pointerEvents: "none" }
            }
            onMouseDown={(e) => e.preventDefault()}
          >
            <span className="doc-table-bar-label">Table</span>
            <button type="button" onClick={() => chain().addRowBefore().run()}>+ Row above</button>
            <button type="button" onClick={() => chain().addRowAfter().run()}>+ Row below</button>
            <button type="button" onClick={() => chain().addColumnBefore().run()}>+ Col left</button>
            <button type="button" onClick={() => chain().addColumnAfter().run()}>+ Col right</button>
            <span className="doc-sep" />
            <button type="button" disabled={!editor.can().command(deleteRow)} onClick={() => chain().command(deleteRow).run()}>Del row</button>
            <button type="button" disabled={!editor.can().command(deleteColumn)} onClick={() => chain().command(deleteColumn).run()}>Del col</button>
            <span className="doc-sep" />
            <button type="button" disabled={!editor.can().mergeCells()} onClick={() => chain().mergeCells().run()}>Merge</button>
            <button type="button" disabled={!editor.can().splitCell()} onClick={() => chain().splitCell().run()}>Split</button>
            <span className="doc-sep" />
            <div className="doc-menu-wrap" style={{ position: "relative" }}>
              <button type="button" aria-haspopup="dialog" aria-expanded={menu === "cellFill"} onClick={() => pickMenu("cellFill")}>
                Cell fill <ChevronIcon dir="down" size={11} />
              </button>
              {menu === "cellFill" && (
                <div className="doc-pop doc-pop--right" role="dialog" aria-label="Cell fill color" onMouseDown={(e) => e.stopPropagation()}>
                  <div className="doc-pop-head">Cell background</div>
                  <div className="doc-swatches">
                    {HIGHLIGHT_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`doc-swatch${cellFill.toLowerCase() === c ? " on" : ""}`}
                        style={{ background: c }}
                        aria-label={`Fill ${c}`}
                        onClick={() => setCellFill(c)}
                      />
                    ))}
                  </div>
                  <div className="doc-color-foot">
                    <button type="button" className="doc-pop-reset" onClick={() => setCellFill(null)}>
                      None
                    </button>
                  </div>
                </div>
              )}
            </div>
            <button type="button" aria-pressed={tableBorderStyle === "none"} onClick={toggleTableBorders}>
              {tableBorderStyle === "none" ? "Borderless" : "All borders"}
            </button>
            <span className="doc-sep" />
            <button type="button" className="danger" onClick={() => chain().deleteTable().run()}>Delete table</button>
          </div>
        )}

        {focus && (
          <button type="button" className="doc-focus-exit action" onClick={() => setFocus(false)}>
            Exit focus <span className="kbd">Esc</span>
          </button>
        )}

        {finding && <DocFind initialQuery={c.findSeed.query} focusNonce={c.findSeed.nonce} editor={editor} close={() => { setFinding(false); editor.commands.focus(); }} />}

        {/* Floating Anchored Link Popover */}
        {linkViewVisible && currentLinkHref && (
          <div
            ref={linkPopRef}
            className={`doc-link-pop${linkPopPos?.placement === "above" ? " doc-link-pop--above" : ""}`}
            role="group"
            aria-label="Link actions"
            style={
              linkPopPos
                ? { top: linkPopPos.top, left: linkPopPos.left }
                : { top: -9999, left: -9999, visibility: "hidden", pointerEvents: "none" }
            }
            onMouseDown={(e) => {
              if (!(e.target as Element).closest("a")) e.preventDefault();
            }}
          >
            <span className="doc-link-pop-icon" aria-hidden="true">
              <ToolSvg size={14}>
                <circle cx="10" cy="10" r="7" />
                <path d="M3 10h14M10 3a11 11 0 0 1 0 14M10 3a11 11 0 0 0 0 14" />
              </ToolSvg>
            </span>
            <a href={currentLinkHref} target="_blank" rel="noopener noreferrer" title={currentLinkHref}>
              {currentLinkHref}
            </a>
            <span className="doc-link-pop-actions">
              <button
                type="button"
                className={`doc-link-icon-btn${copiedHref === currentLinkHref ? " is-copied" : ""}`}
                title={copiedHref === currentLinkHref ? "Copied" : "Copy link"}
                aria-label={copiedHref === currentLinkHref ? "Link copied" : "Copy link"}
                onClick={() => void copyLink(currentLinkHref)}
              >
                {copiedHref === currentLinkHref ? (
                  <>
                    <ToolSvg size={14}>
                      <path d="m4 10.5 4 4 8-9" />
                    </ToolSvg>
                    <span className="doc-link-copied-label">Copied</span>
                  </>
                ) : (
                  <ToolSvg size={14}>
                    <rect x="7" y="7" width="9" height="9" rx="1.5" />
                    <path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" />
                  </ToolSvg>
                )}
              </button>
              <button
                type="button"
                className="doc-link-icon-btn"
                title="Edit link"
                aria-label="Edit link"
                onClick={openLink}
              >
                <ToolSvg size={14}>
                  <path d="M13.5 3.5 16.5 6.5 7 16H4v-3l9.5-9.5z" />
                  <path d="m11.5 5.5 3 3" />
                </ToolSvg>
              </button>
              <button
                type="button"
                className="doc-link-icon-btn danger"
                title="Remove link"
                aria-label="Remove link"
                onClick={() => chain().extendMarkRange("link").unsetLink().run()}
              >
                <ToolSvg size={14}>
                  <path d="M8.5 11.5 7 13a2.83 2.83 0 0 1-4-4l2.5-2.5a2.83 2.83 0 0 1 4 0" />
                  <path d="M11.5 8.5 13 7a2.83 2.83 0 0 1 4 4l-2.5 2.5a2.83 2.83 0 0 1-4 0" />
                  <path d="M3 3l14 14" />
                </ToolSvg>
              </button>
            </span>
          </div>
        )}

        {/* Floating In-Place Link Editor */}
        {link !== null && !finding && (
          <div
            ref={linkPopRef}
            className={`doc-link-pop doc-link-editor${linkPopPos?.placement === "above" ? " doc-link-pop--above" : ""}`}
            role="dialog"
            aria-label="Link address"
            style={
              linkPopPos
                ? { top: linkPopPos.top, left: linkPopPos.left }
                : { top: -9999, left: -9999, visibility: "hidden", pointerEvents: "none" }
            }
          >
            <span className="doc-link-pop-icon" aria-hidden="true">
              <ToolSvg size={14}>
                <path d="M8.5 11.5a3.5 3.5 0 0 0 5 0l2.5-2.5a3.5 3.5 0 0 0-5-5L9.5 5.5" />
                <path d="M11.5 8.5a3.5 3.5 0 0 0-5 0L4 11a3.5 3.5 0 0 0 5 5l1.5-1.5" />
              </ToolSvg>
            </span>
            <input
              autoFocus
              aria-label="Link address"
              placeholder="https://example.com or mailto:…"
              value={link}
              onChange={(e) => { setLink(e.target.value); setLinkError(""); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  closeLinkEditor();
                }
              }}
            />
            <button type="button" className="solid" onClick={() => applyLink()}>
              Apply
            </button>
            <button type="button" onClick={closeLinkEditor}>
              Cancel
            </button>
            {linkError && <div className="doc-link-error" role="alert">{linkError}</div>}
          </div>
        )}

  </>);
}
