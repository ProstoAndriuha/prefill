import { durationLabel, shortDate, timeLabel } from "./dates";
import { parseSentence, tokenKey } from "./sentence";
import { remindLabel, repeatLabel } from "./when";
import { TaskDialog } from "./TaskDialog";
import { highlight, Property } from "./QuickAddControls";
import type { QuickAddModel } from "./useQuickAddController";
import { examples, suggestions, field, modKey } from "./useQuickAddController";
export function QuickAddForm({ c }: { c: QuickAddModel }) {
  const {
    today,
    lists,
    onClose,
    sentence,
    text,
    setText,
    notes,
    setNotes,
    setList,
    setSection,
    estimate,
    setEstimate,
    tags,
    setTags,
    setPicking,
    panel,
    setPanel,
    added,
    literal,
    setLiteral,
    setIgnored,
    title,
    listSelect,
    s,
    parsed,
    toList,
    sections,
    toSection,
    level,
    repeat,
    time,
    current,
    minutes,
    allTags,
    suggest,
    uncertain,
    invalid,
    focusTitle,
    consume,
    apply,
    changePriority,
    toggle,
    submit,
    onKey,
  } = c;
  return (
<TaskDialog label="New task" width="max-w-[570px]" onClose={onClose} onKeyDown={onKey}>
        <div className="flex items-center justify-between border-b border-hair px-4 py-2 text-sm">
          <strong>New task{added ? ` · ${added} added` : ""}</strong>
          <button type="button" aria-label="Close" onClick={onClose} className="size-9 text-xl">
            ×
          </button>
        </div>
        <div className="space-y-3 px-4 py-4">
          <div className="relative grid grid-cols-[minmax(0,1fr)] text-xl font-semibold tracking-tight">
            <div aria-hidden className="pointer-events-none col-start-1 row-start-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {s ? highlight(text, s.tokens) : <span className="invisible">{text + "\u200b"}</span>}
            </div>
            <textarea
              rows={1}
              ref={title}
              aria-label="Task title"
              value={text}
              placeholder="What needs doing?"
              enterKeyHint="done"
              spellCheck={!s}
              className={`relative col-start-1 row-start-1 w-full resize-none overflow-hidden bg-transparent outline-none placeholder:font-normal placeholder:text-muted ${s ? "text-transparent caret-ink selection:bg-ink/20" : ""}`}
              onChange={(e) => setText(e.target.value.replace(/[\r\n]+/g, " "))}
              onKeyDown={(e) => {
                const el = e.currentTarget;
                if (s && e.key === "Backspace" && el.selectionStart === el.selectionEnd) {
                  const hit = s.tokens.find((t) => t.end === el.selectionStart);
                  if (hit) {
                    e.preventDefault();
                    setIgnored((prev) => new Set(prev).add(tokenKey(hit)));
                  }
                }
              }}
            />
          </div>
          {suggest && (
            <div className="flex flex-wrap gap-1" aria-label="Repeat suggestions">
              {suggestions.map((word) => (
                <button
                  key={word}
                  className="chip"
                  onClick={() => {
                    setText(text.trimEnd() + " " + word + " ");
                    focusTitle();
                  }}
                >
                  Every {word}
                </button>
              ))}
              <button className="chip" onClick={() => setPicking("repeat")}>
                Custom…
              </button>
            </div>
          )}
          <textarea
            aria-label="Notes"
            rows={notes ? 3 : 1}
            value={notes}
            placeholder="Add a description (optional)…"
            onChange={(e) => setNotes(e.target.value)}
            className="block w-full resize-none border-b border-dashed border-hair bg-transparent pb-1.5 text-sm placeholder:text-muted hover:border-ink focus:border-solid focus:border-ink focus:outline-none"
          />
          {s && s.tokens.length > 0 && (
            <p className="break-words text-sm text-muted" aria-live="polite">
              Task name · <strong className="text-ink">{s.title || "Add a name"}</strong>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Property
              name="Date and time"
              value={current.due ? (current.due === today ? "Today" : shortDate(current.due)) + (time ? " · " + timeLabel(time) : "") : null}
              onEdit={() => setPicking("date")}
              onClear={() => apply({ due: null, repeat: null, remind: null, time: null })}
            />
            <Property
              name="Repeat"
              value={repeat ? "↻ " + repeatLabel(repeat, current.due) : null}
              onEdit={() => setPicking("repeat")}
              onClear={() => apply({ ...current, repeat: null })}
            />
            <Property name="Priority" value={level ? "Priority " + level : null} onEdit={() => toggle("priority")} onClear={() => changePriority(0)} />
            <Property
              name="Reminder"
              value={current.remind !== null ? remindLabel(current.remind, time) : null}
              onEdit={() => setPicking("remind")}
              onClear={() => apply({ ...current, remind: null })}
            />
            <Property
              name="Tags"
              value={allTags.length ? allTags.map((t) => "#" + t).join(" ") : null}
              onEdit={() => toggle("tags")}
              onClear={() => {
                if (s) consume("tag");
                else if (!literal) setText(parsed.title);
                setTags("");
              }}
            />
            <Property
              name="Estimate"
              value={minutes ? durationLabel(minutes) : null}
              onEdit={() => toggle("estimate")}
              onClear={() => {
                consume("estimate");
                setEstimate("");
              }}
            />
          </div>
          {repeat?.until && <p className="text-xs text-muted">Repeats through {shortDate(repeat.until)}</p>}
          {panel === "priority" && (
            <div className="flex flex-wrap gap-2">
              {([0, 1, 2, 3] as const).map((n) => (
                <button className="chip" key={n} aria-pressed={level === n} onClick={() => changePriority(n)}>
                  {n ? "Priority " + n : "None"}
                </button>
              ))}
            </div>
          )}
          {(panel === "tags" || panel === "estimate") && (
            <div className="flex items-center gap-2">
              <input
                key={panel}
                autoFocus
                className={field + " flex-1"}
                aria-label={panel === "tags" ? "Tag names" : "Duration"}
                placeholder={panel === "tags" ? "Separate tags with spaces" : "30m or 1h30m"}
                value={panel === "tags" ? tags : estimate}
                onChange={(e) => (panel === "tags" ? setTags : setEstimate)(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setPanel(null);
                    focusTitle();
                  }
                }}
              />
              <button
                className="nbtn"
                onClick={() => {
                  setPanel(null);
                  focusTitle();
                }}
              >
                Done
              </button>
            </div>
          )}
          {estimate.trim() && !minutes && <p role="alert">Enter a duration like 30m or 1h.</p>}
          {current.due && repeat?.until && repeat.until < current.due && <p role="alert">Choose an end date after the start.</p>}
          {uncertain && (
            <p role="alert" className="border-l-2 border-ink pl-2 text-sm">
              Some scheduling words are still in the title. Check Date and Repeat before adding.
            </p>
          )}
          {sentence && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted">
              {!literal && (
                <>
                  <span>Try “every Monday at 9am” or “Submit proposal !high”</span>
                  <button className="underline underline-offset-4" aria-expanded={panel === "examples"} onClick={() => toggle("examples")}>
                    Examples
                  </button>
                </>
              )}
              {(literal || !!s?.tokens.length) && (
                <button
                  className="underline underline-offset-4"
                  onClick={() => {
                    setLiteral(!literal);
                    setPanel(null);
                  }}
                >
                  {literal ? "Read dates and tags" : "Keep as plain text"}
                </button>
              )}
            </div>
          )}
          {panel === "examples" && (
            <div className="max-h-48 overflow-y-auto border border-hair">
              {examples.map((ex) => (
                <button
                  className="block min-h-10 w-full px-3 text-left text-sm hover:bg-paper"
                  key={ex}
                  onClick={() => {
                    const example = parseSentence(ex, today, []);
                    setText(text.trim() ? text.trimEnd() + " " + ex.slice(example.title.length).trim() : ex);
                    setPanel(null);
                    focusTitle();
                  }}
                >
                  {ex}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2 border-t border-hair px-4 py-3">
          <select
            className={field + " flex-1"}
            aria-label="List"
            ref={listSelect}
            value={toList}
            onChange={(e) => {
              consume("list");
              setList(e.target.value);
              setSection(null);
            }}
          >
            <option value="">Inbox</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.data.name}
              </option>
            ))}
          </select>
          {!!sections.length && (
            <select className={field + " flex-1"} aria-label="Column" value={toSection ?? ""} onChange={(e) => setSection(e.target.value)}>
              {sections.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-hair bg-paper px-4 py-3">
          <span className="mr-auto font-mono text-xs text-muted max-md:hidden">{modKey} Enter to add another</span>
          <button className="nbtn" onClick={onClose}>
            Cancel
          </button>
          <button className="nbtn solid" disabled={invalid} onClick={() => submit(false)}>
            Add task
          </button>
        </div>
      </TaskDialog>
  );
}
