import { useEffect, useRef, useState } from "react";
import { durationLabel, shortDate, timeLabel } from "./dates";
import { collectTags, parseQuick, quickTagText } from "./quick";
import { parseEstimate, parseSentence, tokenKey, type Token } from "./sentence";
import { firstDue, remindLabel, repeatLabel } from "./when";
import { DatePicker, type PickerFocus, type Schedule } from "./DatePicker";
import { TaskDialog } from "./TaskDialog";
import type { Entry, List, Priority, Task } from "./types";

export type QuickDefaults = { list: string; due: string | null; section?: string | null; tags?: string[] };
const examples = [
  "Buy groceries tomorrow",
  "Call Alex Friday at 3pm",
  "Read every day at 8pm",
  "Review every Monday and Wednesday",
  "Standup every weekday at 9am",
  "Clean desk every 2 weeks",
  "Pay rent on the 1st of every month",
  "Write article 45m",
  "Buy groceries #personal",
  "Submit proposal !1",
  "Submit proposal !high",
];
const suggestions = ["day", "weekday", "week", "Monday", "month", "year"];
const field = "h-10 min-w-0 border border-hair bg-card px-2 text-sm focus:border-ink";
const modKey = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘" : "Ctrl";
type Panel = "examples" | "estimate" | "tags" | "priority";

export function QuickAdd({
  defaults,
  today,
  lists,
  sentence = false,
  remindDefault,
  onAdd,
  onClose,
}: {
  defaults: QuickDefaults;
  today: string;
  lists: Entry<List>[];
  sentence?: boolean;
  remindDefault: number | null;
  onAdd: (task: Partial<Task> & { title: string }) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [notes, setNotes] = useState("");
  const [priority, setPriority] = useState<Priority>(0);
  const [list, setList] = useState(defaults.list);
  const [section, setSection] = useState(defaults.section);
  const [schedule, setSchedule] = useState<Schedule>({ due: defaults.due, time: null, repeat: null, remind: null });
  const [estimate, setEstimate] = useState("");
  const [tags, setTags] = useState(() => quickTagText(defaults.tags));
  const [picking, setPicking] = useState<PickerFocus | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [added, setAdded] = useState(0);
  const [literal, setLiteral] = useState(false);
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  const title = useRef<HTMLTextAreaElement>(null);
  const listSelect = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);

  const s =
    sentence && !literal
      ? parseSentence(
          text,
          today,
          lists.map((l) => ({ id: l.id, name: l.data.name })),
          ignored,
          schedule.due,
        )
      : null;
  const parsed = s ?? (literal ? { title: text.trim(), tags: [] } : parseQuick(text));
  const toList = s?.list ?? list;
  const sections = lists.find((l) => l.id === toList)?.data.sections ?? [];
  const toSection = sections.find((x) => x.id === section)?.id ?? sections[0]?.id ?? null;
  const level = s?.priority ?? priority;
  const repeat = s?.repeat ?? schedule.repeat;
  const due = s?.due ?? schedule.due;
  const time = s?.time ?? schedule.time;
  const current: Schedule = {
    due: due && repeat ? firstDue(due, repeat) : due,
    time,
    repeat,
    remind: s?.time && !schedule.time ? (schedule.remind ?? remindDefault) : schedule.remind,
  };
  const minutes = s?.estimate ?? parseEstimate(estimate.trim());
  const allTags = collectTags(parsed.tags, tags);
  const suggest = s && /(?:^|\s)every\s*$/i.test(text);
  const uncertain = s && !suggest && /\b(every|starting|until|biweekly|fortnightly|except)\b/i.test(s.title);
  const invalid = !parsed.title || (!!estimate.trim() && !minutes) || !!(current.due && repeat?.until && repeat.until < current.due);
  const focusTitle = () => title.current?.focus();
  // A manual edit consumes just the matching words. Keep the rest of the sentence editable.
  function consume(...kinds: Token["kind"][]) {
    if (!s) return;
    let value = text;
    for (const t of [...s.tokens].reverse()) if (kinds.includes(t.kind)) value = value.slice(0, t.start) + value.slice(t.end);
    if (suggest && kinds.includes("repeat")) value = value.replace(/\bevery\s*$/i, "");
    const next = value.replace(/\s+/g, " ").trim();
    // Removing a schedule must not turn title words like "Daily" into a new schedule.
    if (kinds.includes("repeat")) {
      const leftover = parseSentence(next, today, [], ignored);
      setIgnored(new Set([...ignored, ...leftover.tokens.filter((t) => t.kind === "repeat").map(tokenKey)]));
    }
    setText(next);
  }
  function apply(next: Schedule) {
    consume("date", "repeat", "time");
    setSchedule(next);
    setPicking(null);
    focusTitle();
  }
  function changePriority(value: Priority) {
    consume("priority");
    setPriority(value);
    setPanel(null);
    focusTitle();
  }
  function toggle(next: Panel) {
    if (next === "tags" && panel !== "tags") {
      if (s) consume("tag");
      else if (!literal) setText(parsed.title);
      setTags(allTags.join(" "));
    }
    if (next === "estimate" && s?.estimate) {
      consume("estimate");
      setEstimate(s.estimate + "m");
    }
    setPanel(panel === next ? null : next);
  }
  function submit(again: boolean) {
    if (invalid) return;
    onAdd({ title: parsed.title, notes: notes.trim(), tags: allTags, list: toList, section: toSection, priority: level, estimate: minutes, ...current });
    if (!again) return onClose();
    setText("");
    setNotes("");
    setEstimate("");
    setTags(quickTagText(defaults.tags));
    setPanel(null);
    setLiteral(false);
    setSchedule({ ...schedule, repeat: null, time: null, remind: null });
    setIgnored(new Set());
    setAdded((n) => n + 1);
    focusTitle();
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape" && panel) {
      e.preventDefault();
      setPanel(null);
      focusTitle();
      return;
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.target === title.current || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit(e.ctrlKey || e.metaKey);
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.code === "KeyD") {
        e.preventDefault();
        apply(current.due ? { due: null, time: null, repeat: null, remind: null } : { ...current, due: today });
      }
      if (e.code === "KeyP") {
        e.preventDefault();
        changePriority(((level + 1) % 4) as Priority);
      }
      if (e.code === "KeyM") {
        e.preventDefault();
        listSelect.current?.focus();
      }
    }
  }

  return (
    <>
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
      {picking && (
        <DatePicker
          title={parsed.title}
          today={today}
          initial={current}
          focus={picking}
          remindDefault={remindDefault}
          onClose={() => setPicking(null)}
          onSet={apply}
        />
      )}
    </>
  );
}
function highlight(text: string, tokens: Token[]) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const t of tokens) {
    if (t.start > at) out.push(text.slice(at, t.start));
    out.push(
      <mark key={t.start} className="bg-[color-mix(in_srgb,var(--color-ink)_10%,transparent)] text-ink shadow-[inset_0_-2px_0_var(--color-ink)]">
        {text.slice(t.start, t.end)}
      </mark>,
    );
    at = t.end;
  }
  out.push(text.slice(at) || "\u200b");
  return out;
}

function Property({ name, value, onEdit, onClear }: { name: string; value: string | null; onEdit: () => void; onClear: () => void }) {
  return (
    <span className="inline-flex min-w-0 max-w-full">
      <button className="chip min-w-0" aria-label={name} aria-description={value ?? undefined} aria-pressed={!!value} onClick={onEdit}>
        <span className="truncate">{value ?? (name === "Date and time" ? "Date" : name)}</span>
      </button>
      {value && (
        <button
          className="w-7 shrink-0 border-l border-paper/40 bg-ink text-paper hover:opacity-80 max-md:w-9"
          aria-label={name === "Date and time" ? "Clear date, time, repeat and reminder" : "Clear " + name.toLowerCase()}
          onClick={onClear}
        >
          ×
        </button>
      )}
    </span>
  );
}
