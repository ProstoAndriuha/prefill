import {DrivePicker} from "../DrivePicker";
import { Dialog } from "./Dialog";
import { MAX_PRINTS } from "../journal/types";
import { VoiceRecorder } from "./EditorVoice";
import type { EditorModel } from "./useEditorController";
export function EditorPanels({ c }: { c: EditorModel }) {
  const {
    store,
    id,
    onDay,
    today,
    j,
    panel,
    setPanel,
    jump,
    setJump,
    setPromptOffset,
    savingFiles,
    rightPages,
    setDraw,
    prints,
    add,
    pickFiles,
    page,
    jumpError,
  } = c;
  return (
<>{panel === "Go to date" && (
        <Dialog title={panel} close={() => setPanel(null)}>
          <form
            className="grid gap-3 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!jumpError) {
                onDay(jump);
                setPanel(null);
              }
            }}
          >
            <label>
              Date
              <input type="date" required max={today} value={jump} onChange={(e) => setJump(e.target.value)} />
            </label>
            {jumpError && <p role="alert">{jumpError}</p>}
            <button className="action primary" disabled={!!jumpError}>
              Open date
            </button>
          </form>
        </Dialog>
      )}
      {panel === "Insert" && (
        <Dialog title="Insert" close={() => setPanel(null)}>
          <DrivePicker disabled={savingFiles||prints.length>=MAX_PRINTS} pick={f=>{setPanel(null);void add([f])}}/>
          {[
            ["Photo", "image/*"],
            ["Camera", "image/*"],
            ["Video", "video/*"],
            ["Audio", "audio/*"],
            ["File", "*/*"],
          ].map(([label, accept]) => (
            <button
              key={label}
              className="choice"
              disabled={savingFiles || prints.length >= MAX_PRINTS}
              onClick={() => {
                setPanel(null);
                setDraw(null);
                pickFiles(accept, label === "Camera");
              }}
            >
              {label}
            </button>
          ))}
          <button
            className="choice"
            disabled={prints.length >= MAX_PRINTS}
            onClick={() => setPanel("Voice")}
          >
            Voice note · record
          </button>
          <button
            className="choice border-t border-hair"
            onClick={() => {
              if (j.prompts) setPromptOffset((x) => x + 1);
              store.editJournal(id, { prompts: true });
              setPanel(null);
              setDraw(null);
            }}
          >
            Writing prompt
          </button>
          {!!page?.removed?.length && (
            <button className="choice" onClick={() => setPanel("Removed attachments")}>
              Removed attachments ({page.removed.length})
            </button>
          )}
          <p className="p-4 text-xs text-muted">
            {prints.length} of {MAX_PRINTS} attachments used. Prints sit in the page's text flow by default; pick one and choose Free on page to drag it anywhere.
          </p>
        </Dialog>
      )}
      {panel === "Voice" && (
        <Dialog title="Record a voice note" close={() => setPanel(null)}>
          <VoiceRecorder
            onDone={(file) => {
              setPanel(null);
              setDraw(null);
              void add([file]);
            }}
          />
        </Dialog>
      )}
      {panel === "Removed attachments" && (
        <Dialog title={panel} close={() => setPanel(null)}>
          {page?.removed?.map((x) => (
            <div key={x.file} className="space-y-2 p-4">
              <p>{store.files.get(x.file)?.data.name}</p>
              <button
                className="action"
                disabled={prints.length >= MAX_PRINTS}
                onClick={() => {
                  store.restorePrint(rightPages[0].id, x.file);
                  setPanel(null);
                }}
              >
                Restore
              </button>
              <button
                className="action"
                onClick={() => {
                  if (confirm("Remove this link? The file stays in Drive.")) {
                    void store.discardPrint(rightPages[0].id, x.file);
                    setPanel(null);
                  }
                }}
              >
                Remove link
              </button>
              <a href={`/drive/#${x.file}`} target="_blank" rel="noopener" className="action">Manage in Drive</a>
            </div>
          ))}
        </Dialog>
      )}
      {savingFiles && (
        <p role="status" className="text-center text-xs">
          Saving attachments…
        </p>
      )}</>
  );
}
