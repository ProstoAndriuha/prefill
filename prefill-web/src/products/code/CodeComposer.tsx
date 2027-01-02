import { CodeIcon } from "./CodeIcon";
import { ModelPicker } from "./ModelPicker";
import "./code.css";
export function CodeComposer({ c }: { c: ReturnType<typeof import("./useCodeController").useCodeController> }) {
 const {
    selections,
    setSelections,
    providers,
    prompt,
    setPrompt,
    delivery,
    sendPhase,
    composerRef,
    activeThread,
    sendCmd,
    isRunning,
  } = c;
 return (<div className="code-compose-box">
                  <textarea
                    ref={composerRef}
                    className="code-compose-input"
                    aria-label="Message Prefill Code"
                    placeholder="Ask Prefill Code to do something…"
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    rows={1}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                  <div className="code-compose-footer">
                    {!activeThread ? (
                      <span>No thread selected</span>
                    ) : (
                      <fieldset className="code-compose-model" disabled={isRunning || !!sendPhase} key={activeThread.id}>
                        <ModelPicker compact providers={providers}
                          value={selections[activeThread.id] ?? { provider: activeThread.provider, model: activeThread.model, effort: activeThread.reasoning_effort }}
                          onChange={choice => setSelections(prev => ({ ...prev, [activeThread.id]: choice }))} />
                      </fieldset>
                    )}
                    <div className="code-row">
                      {isRunning && <button type="button" className="code-btn" onClick={() => sendCmd({ kind: "cancel" })}>Stop</button>}
                      <button type="submit" className="code-send" aria-label="Send message" disabled={!prompt.trim() || !activeThread || !!delivery || !(selections[activeThread.id]?.model ?? activeThread.model).trim()}>
                        <CodeIcon name="arrow" size={17} />
                      </button>
                    </div>
                  </div>
                </div>);
}
