import { EditorContent } from "@tiptap/react";
import { formatWordCount } from "./word-count";

import { pageSheetStyle, PageSetupDialog } from "./docs-page-setup";


import type { DocsController } from "./docs-controller-types";
export function DocsPaper({ c }: { c: DocsController }) {
  const { phone, outline, toggleOutline, deskRef, panel, focus, pageSetupOpen, setPageSetupOpen, goalEdit, setGoalEdit, pageSetup, updatePageSetup, pageDims, rulerTicks, headings, chain, docStyle, goal, readMin, editor, latest, changeRef, words, selectedWords, characters, formatPanel } = c;
  return (<>
        <section className="paperdesk" ref={deskRef}>
          {outline && (
            <aside className="docoutline" aria-label="Outline">
              <small>OUTLINE</small>
              {headings.length === 0 && <p className="m-0 text-[12px] text-muted">No headings yet. Add Heading 1 or 2 and an outline appears here.</p>}
              {headings.map((h) => (
                <button
                  key={h.pos}
                  style={{ paddingLeft: h.level * 10 }}
                  onClick={() => {
                    if (phone) {
                      toggleOutline(false);
                      const heading = editor.view.nodeDOM(h.pos);
                      if (heading instanceof HTMLElement) heading.scrollIntoView({ block: "start" });
                    } else {
                      chain().setTextSelection(h.pos + 1).scrollIntoView().run();
                    }
                  }}
                >
                  {h.text}
                </button>
              ))}
              <small>{formatWordCount(words, selectedWords)}</small>
            </aside>
          )}
          <div className="doc-sheet" style={pageSheetStyle(pageSetup)}>
            {!focus && !phone && (
              <div className="doc-ruler" aria-hidden="true">
                <div className="doc-ruler-margin doc-ruler-margin--left" />
                <div className="doc-ruler-scale">
                  {rulerTicks.map((n) => (
                    <span key={n} style={{ left: `${(n / pageDims.contentWidthIn) * 100}%` }}>{n}</span>
                  ))}
                </div>
                <div className="doc-ruler-margin doc-ruler-margin--right" />
              </div>
            )}
            <article className={`doc-style-${docStyle} ${focus ? "doc-focus-article" : ""}`}>
              <EditorContent editor={editor} />
            </article>
          </div>
        </section>

        {!focus && (
          <footer className="doc-footer doc-statusbar" role="status" aria-live="polite">
            <span className="doc-status-metrics">
              {formatWordCount(words, selectedWords)} · {characters} {characters === 1 ? "character" : "characters"}
              {editor.state.selection.empty ? "" : " selected"} · {readMin} min read
            </span>
            <span className="doc-status-right">
              {goal > 0 ? (
                <span className="doc-goal" title={`Writing goal: ${goal} words`}>
                  <span className="doc-goal-bar" aria-hidden>
                    {Array.from({ length: 12 }, (_, i) => (
                      <i key={i} className={i < Math.round(Math.min(1, words / goal) * 12) ? "on" : ""} />
                    ))}
                  </span>
                  {words}/{goal} words
                  <button type="button" onClick={() => setGoalEdit(String(goal))}>
                    Edit goal
                  </button>
                </span>
              ) : (
                <button type="button" className="doc-goal-btn" onClick={() => setGoalEdit("300")}>
                  Set a writing goal
                </button>
              )}
              {goalEdit !== null && (
                <span className="doc-goal-edit">
                  <input
                    autoFocus
                    type="number"
                    min={10}
                    max={100000}
                    aria-label="Words goal"
                    value={goalEdit}
                    onChange={(e) => setGoalEdit(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setGoalEdit(null);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const n = Math.max(10, Math.round(Number(goalEdit) || 0));
                      changeRef.current({ ...latest.current, goal: n });
                      setGoalEdit(null);
                    }}
                  >
                    Save
                  </button>
                  {goal > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        changeRef.current({ ...latest.current, goal: undefined });
                        setGoalEdit(null);
                      }}
                    >
                      Clear
                    </button>
                  )}
                  <button type="button" onClick={() => setGoalEdit(null)}>
                    Cancel
                  </button>
                </span>
              )}
            </span>
          </footer>
        )}

        {!focus && phone && panel && formatPanel}
        {pageSetupOpen && (
          <PageSetupDialog
            value={pageSetup}
            onApply={updatePageSetup}
            onClose={() => setPageSetupOpen(false)}
          />
        )}
  </>);
}
