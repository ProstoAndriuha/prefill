import { CodeComposer } from "./CodeComposer";
import { CodeConversation } from "./CodeConversation";
import { CodeThreadHeader } from "./CodeThreadHeader";
import { restoreDraft } from "./promptDelivery";

import "./code.css";

export function CodeWorkspace({ c }: { c: ReturnType<typeof import("./useCodeController").useCodeController> }) {
 const {
    selections,
    activeId,
    setDrafts,
    prompt,
    setPrompt,
    sendingRef,
    sendPromptText,
    archived,
  } = c;
 return (<main className="code-main">
              <CodeThreadHeader c={c} />

              <CodeConversation c={c} />

              {archived ? <div className="code-composer">Read-only history. Start a cloud thread from the sidebar.</div> : <form
                className="code-composer"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!prompt.trim() || (activeId && selections[activeId] && !selections[activeId].model.trim())) return;
                  if (!activeId || sendingRef.current) return;
                  const submitted = prompt;
                  setPrompt("");
                  if (!await sendPromptText(submitted)) {
                    setDrafts(previous => restoreDraft(previous, activeId, submitted));
                  }
                }}
              >
                <CodeComposer c={c} />
                <div className="code-compose-hint">Enter to send <span>·</span> Shift + Enter for a new line</div>
              </form>}
            </main>);
}
