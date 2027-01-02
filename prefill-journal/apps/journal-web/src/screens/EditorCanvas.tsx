import type { Stroke } from "../journal/types";
import { pageDate, promptFor } from "../journal/look";
import { DoodleLayer } from "./Doodle";
import { PrintLayer } from "./Prints";
import { MoodRow } from "./EditorMood";
import { Body, Also } from "./EditorText";
import type { EditorModel } from "./useEditorController";
export function EditorCanvas({ c }: { c: EditorModel }) {
  const {
    store,
    id,
    onEntry,
    today,
    j,
    full,
    days,
    promptOffset,
    setPromptOffset,
    size,
    ink,
    retry,
    turn,
    right,
    rightPages,
    pen,
    canWrite,
    draw,
    sheet,
    problems,
    setProblems,
    dropping,
    setDropping,
    prints,
    add,
    onDrop,
    onPaste,
    area,
    write,
    onTouchStart,
    onTouchEnd,
    number,
    page,
    low,
    heading,
  } = c;
  return (
<><div className="flex min-h-0 flex-1 flex-col overflow-y-auto" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <article
          ref={sheet}
          key={right ?? "none"}
          style={low ? { minHeight: low } : undefined}
          onDragOver={(e) => {
            if (!canWrite || !e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropping(false)}
          onDrop={onDrop}
          className={`sheet sheet-${j.paper} ${prints.some((p) => (p.place ?? "flow") === "flow") ? "sheet-has-flow" : ""} mx-auto w-full max-w-[760px] flex-1 shrink-0 ${turn ? "enter-fade" : ""} journal-page-turn-${turn ?? "idle"}`}
          aria-label={right ? `Page ${number}, ${pageDate(right)}${right === today ? ", today" : ""}` : "No pages yet"}
        >
          {right ? (
            <>
              <h1 className="flex min-h-12 items-baseline text-[26px] font-semibold tracking-[-0.02em]">{heading}</h1>
              <MoodRow
                mood={page?.mood}
                custom={store.settings.customMoods ?? []}
                editable={canWrite}
                onPick={(mood) => right && store.writePage(id, right, { mood })}
                onAddCustom={(m) => store.saveSettings({ customMoods: [...(store.settings.customMoods ?? []), m] })}
                onRemoveCustom={(m) => store.saveSettings({ customMoods: (store.settings.customMoods ?? []).filter((x) => x.id !== m) })}
              />
              {j.prompts && canWrite && (
                <p className="group text-[13.5px] leading-8 text-muted">
                  {promptFor(right, promptOffset)}{" "}
                  <button className="underline" onClick={() => setPromptOffset((n) => n + 1)}>
                    Another prompt
                  </button>{" "}
                  <button type="button" onClick={() => store.editJournal(id, { prompts: false })} className="underline">
                    Hide prompts
                  </button>
                </p>
              )}
              {canWrite ? (
                <textarea
                  ref={area}
                  key={right}
                  autoFocus={right === today}
                  readOnly={!!draw}
                  aria-label={right === today ? "Today's entry" : `Entry for ${pageDate(right)}`}
                  className={`ink ink-${pen}`}
                  value={page?.body ?? ""}
                  placeholder={page ? "" : "Start writing."}
                  spellCheck
                  onChange={(e) => write({ field: "body", value: e.target.value })}
                  onPaste={onPaste}
                />
              ) : (
                <Body page={rightPages[0]} />
              )}
              {rightPages.slice(1).map((p) => (
                <Also key={p.id} page={p} onEntry={onEntry} />
              ))}
              <DoodleLayer
                key={`d-${right}`}
                strokes={page?.doodle ?? []}
                tool={canWrite ? draw : null}
                editable={canWrite}
                size={size}
                ink={ink}
                penAlways
                onChange={(value: Stroke[]) => write({ field: "doodle", value })}
              />
              <PrintLayer key={`p-${right}`} store={store} journal={id} day={right} prints={prints} colour={j.colour} editable={canWrite && !draw} />
              {dropping && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center border-2 border-dashed border-ink bg-paper/70 font-mono text-[13px]"
                >
                  Drop to add it to this page
                </div>
              )}
              {problems.length > 0 && (
                <div role="alert" className="relative z-30 mt-4 border border-ink bg-paper p-3 text-[13px] leading-[1.5]">
                  {problems.map((p, i) => (
                    <p key={i}>
                      <span className="font-medium">{p.name}:</span> {p.why}
                    </p>
                  ))}
                  {!!retry.length && (
                    <button type="button" className="action mr-3" onClick={() => void add(retry)}>
                      Retry
                    </button>
                  )}
                  <button type="button" onClick={() => setProblems([])} className="mt-1 underline">
                    Dismiss
                  </button>
                </div>
              )}
              {full && right === days.at(-1) && <p className="mt-6 text-[13px] text-muted">Last page. The next day starts Volume {j.volume + 1}.</p>}
            </>
          ) : (
            <p className="text-[13.5px] leading-[1.5] text-muted">This journal has no pages yet.</p>
          )}
        </article>
      </div></>
  );
}
