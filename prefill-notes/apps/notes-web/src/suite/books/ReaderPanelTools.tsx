import type { useReaderController } from "./useReaderController";

import { drawTools } from "./Page";

export function ReaderPanelTools({ c, source }: { c: ReturnType<typeof useReaderController>; source: NonNullable<ReturnType<typeof useReaderController>["source"]> }) {
  const {
    pdf,
    panel,
    show,
    prefs,
    setGroup,
    penOnly,
    stylus,
    choose,
    weight,
    setWeight,
    preference,
    pane,
    add,
    swatches,
    historyButtons,
  } = c;
  return (
    <>{panel === "Tools" && (
                  <>
                    <button onClick={() => add("Note", true)}>Add note</button>
                    <button onClick={() => add("Book note", true)}>Book note</button>
                    <div className="bk-line">{historyButtons}</div>
                    <p>Select text to highlight, underline or comment.</p>
                    {(pdf || source.epub?.fixed) && (
                      <>
                        {swatches}
                        <label>
                          <span>
                            <input
                              type="checkbox"
                              checked={prefs.leftHand}
                              onChange={(e) => preference({ leftHand: e.target.checked })}
                            />{" "}
                            Left-handed tools
                          </span>
                          <span>
                            <input type="checkbox" checked={penOnly} onChange={(e) => stylus(e.target.checked)} /> Stylus only ·
                            pan with fingers
                          </span>
                          Stroke width
                          <input type="range" min="1" max="12" value={weight} onChange={(e) => setWeight(+e.target.value)} />
                        </label>
                        <div className="bk-line">
                          {drawTools.map((t) => (
                            <button
                              key={t}
                              onClick={() => {
                                setGroup([]);
                                choose(t);
                                show("");
                              }}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    {pdf && <button onClick={() => pane("PDF copy")}>Export annotated PDF</button>}
                    <small>
                      Use arrows to turn pages, Ctrl/⌘ F to find, H to highlight, N for a note, Ctrl/⌘ Z to undo and Escape to
                      close tools.
                    </small>
                  </>
                )}</>
  );
}
