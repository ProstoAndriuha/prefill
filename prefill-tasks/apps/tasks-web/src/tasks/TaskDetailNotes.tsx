import { Close, Down, Plus, Tick, Up } from "./pixels";
import type { DetailModel } from "./useDetailController";
import { ago, Grow } from "./useDetailController";
export function TaskDetailNotes({ c }: { c: DetailModel }) {
  const {
    onEdit,
    t,
    newSub,
    setNewSub,
    subRefs,
    subs,
    setSubs,
    moveSubBtnRefs,
    reorderSub,
    addSub,
    stop,
  } = c;
  return (
<><section aria-labelledby="sub-h" className="px-4 pt-5 max-md:px-0">
        <h2 id="sub-h" className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold max-md:px-4 max-md:font-mono max-md:font-normal max-md:text-muted">
          Subtasks {subs.length > 0 && <span className="font-mono font-normal text-muted">{`${subs.filter((s) => s.done).length}/${subs.length}`}</span>}
        </h2>
        <ul>
          {subs.map((s, i) => (
            <li key={s.id} className="flex items-center gap-2.5 border-b border-row py-1 max-md:px-4">
              <button
                type="button"
                className="cb small"
                aria-pressed={s.done}
                aria-label={(s.done ? "Mark not done: " : "Complete: ") + s.title}
                onClick={() => setSubs(subs.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)))}
              >
                {s.done && <Tick size={10} />}
              </button>
              <input
                ref={(el) => void (el ? subRefs.current.set(s.id, el) : subRefs.current.delete(s.id))}
                aria-label="Subtask"
                value={s.title}
                onChange={(e) => setSubs(subs.map((x) => (x.id === s.id ? { ...x, title: e.target.value } : x)))}
                onKeyDown={(e) => {
                  stop(e);
                  if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                    e.preventDefault();
                    reorderSub(s.id, e.key === "ArrowUp" ? -1 : 1, "input");
                    return;
                  }
                  if (e.key === "Backspace" && s.title === "") {
                    e.preventDefault();
                    setSubs(subs.filter((x) => x.id !== s.id));
                    subRefs.current.get(subs[i - 1]?.id)?.focus();
                  }
                  if (e.key === "Enter") (e.preventDefault(), document.getElementById("new-sub")?.focus());
                }}
                className={`h-8 min-w-0 flex-1 bg-transparent text-[14px] outline-none max-md:h-11 max-md:text-[15px] ${s.done ? "text-muted line-through" : ""}`}
              />
              {subs.length > 1 && (
                <div className="flex items-center" onKeyDown={(e) => {
                  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                  e.preventDefault();
                  reorderSub(s.id, e.key === "ArrowUp" ? -1 : 1, "button");
                }}>
                  <button
                    ref={(el) => void (el ? moveSubBtnRefs.current.set(`${s.id}:up`, el) : moveSubBtnRefs.current.delete(`${s.id}:up`))}
                    type="button"
                    disabled={i === 0}
                    aria-label={`Move subtask up: ${s.title}`}
                    title="Move up (Alt+Up)"
                    onClick={() => reorderSub(s.id, -1, "button")}
                    className="grid size-7 place-items-center text-muted hover:text-ink disabled:opacity-30 disabled:hover:text-muted max-md:size-10"
                  >
                    <Up size={12} />
                  </button>
                  <button
                    ref={(el) => void (el ? moveSubBtnRefs.current.set(`${s.id}:down`, el) : moveSubBtnRefs.current.delete(`${s.id}:down`))}
                    type="button"
                    disabled={i === subs.length - 1}
                    aria-label={`Move subtask down: ${s.title}`}
                    title="Move down (Alt+Down)"
                    onClick={() => reorderSub(s.id, 1, "button")}
                    className="grid size-7 place-items-center text-muted hover:text-ink disabled:opacity-30 disabled:hover:text-muted max-md:size-10"
                  >
                    <Down size={12} />
                  </button>
                </div>
              )}
              <button type="button" aria-label={`Delete subtask ${s.title}`} onClick={() => setSubs(subs.filter((x) => x.id !== s.id))} className="grid size-7 place-items-center text-muted hover:text-ink max-md:size-9">
                <Close size={8} />
              </button>
            </li>
          ))}
          <li className="flex items-center gap-2.5 py-1 max-md:px-4">
            <span className="grid w-[18px] place-items-center text-muted">
              <Plus />
            </span>
            <input
              id="new-sub"
              aria-label="Add subtask"
              value={newSub}
              onChange={(e) => setNewSub(e.target.value)}
              onKeyDown={(e) => {
                stop(e);
                if (e.key === "Enter") (e.preventDefault(), addSub());
              }}
              onBlur={addSub}
              placeholder="Add subtask"
              enterKeyHint="enter"
              className="h-8 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted max-md:h-11 max-md:text-[15px]"
            />
          </li>
        </ul>
      </section>

      <section aria-labelledby="notes-h" className="px-4 pt-5">
        <h2 id="notes-h" className="mb-1.5 text-[13px] font-semibold max-md:font-mono max-md:font-normal max-md:text-muted">
          Notes
        </h2>
        <Grow
          aria-labelledby="notes-h"
          value={t.notes}
          onChange={(e) => onEdit({ notes: e.target.value })}
          onKeyDown={stop}
          placeholder="Add notes"
          className="min-h-24 w-full resize-none border border-hair bg-transparent p-2.5 text-[14px] leading-[1.55] outline-none focus:border-ink max-md:text-[15px]"
        />
      </section>

      <p className="mt-auto px-4 pb-4 pt-6 font-mono text-[12px] text-muted max-md:pb-[max(1rem,env(safe-area-inset-bottom))]">
        {`Encrypted on this device · created ${ago(t.created)}${t.updated - t.created > 2000 ? ` · edited ${ago(t.updated)}` : ""}`}
      </p></>
  );
}
