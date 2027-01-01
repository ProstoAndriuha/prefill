import { durationLabel } from "./dates";
import { parseEstimate } from "./sentence";
import { Close } from "./pixels";
import { type Priority } from "./types";
import { remindLabel, repeatLabel } from "./when";
import { placeLabel } from "./Extras";
import type { DetailModel } from "./useDetailController";
import { Field, pick } from "./useDetailController";
export function TaskDetailFields({ c }: { c: DetailModel }) {
  const {
    lists,
    today,
    onEdit,
    onTag,
    onPick,
    onPlace,
    t,
    done,
    newTag,
    setNewTag,
    listRef,
    tagRef,
    estRef,
    est,
    setEst,
    list,
    addTag,
    stop,
    due,
  } = c;
  return (
<div className="px-4 max-md:px-0">
        <Field label="List">
          <select
            ref={listRef}
            aria-label="List"
            value={t.list}
            onChange={(e) => onEdit({ list: e.target.value })}
            onKeyDown={stop}
            className="h-8 max-w-full border border-hair bg-transparent px-1.5 text-[14px] hover:border-ink focus:border-ink"
          >
            <option value="">Inbox</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.data.name || "Untitled list"}
              </option>
            ))}
          </select>
          <span className="kbd ml-auto">M</span>
        </Field>
        {list && list.data.sections.length > 0 && (
          <Field label="Section">
            <select
              aria-label="Section"
              value={t.section && list.data.sections.some((x) => x.id === t.section) ? t.section : list.data.sections[0].id}
              onChange={(e) => onEdit({ section: e.target.value })}
              onKeyDown={stop}
              className="h-8 max-w-full border border-hair bg-transparent px-1.5 text-[14px] hover:border-ink focus:border-ink"
            >
              {list.data.sections.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name || "Untitled section"}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Due">
          <button type="button" className={pick} onClick={() => onPick("date")}>
            <span className={t.due && t.due < today && !done ? "late" : ""}>{due}</span>
          </button>
          <span className="kbd ml-auto">D</span>
        </Field>
        <Field label="Repeat">
          <button type="button" className={pick} onClick={() => onPick("repeat")}>
            {repeatLabel(t.repeat, t.due)}
          </button>
          <span className="kbd ml-auto">R</span>
        </Field>
        <Field label="Reminder">
          <button type="button" className={pick} onClick={() => onPick("remind")}>
            {t.due ? remindLabel(t.remind, t.time) : "None"}
          </button>
          <span className="kbd ml-auto">B</span>
        </Field>
        <Field label="Place">
          <button type="button" className={pick} onClick={onPlace}>
            {t.place ? placeLabel(t.place) : "None"}
          </button>
          <span className="kbd ml-auto">O</span>
        </Field>
        <Field label="Estimate">
          <input
            ref={estRef}
            aria-label="Estimate, like 30m or 1h30m"
            value={est ?? (t.estimate ? durationLabel(t.estimate).replace(/ /g, "") : "")}
            placeholder="None, or 30m, 2h"
            onChange={(e) => setEst(e.target.value)}
            onBlur={() => {
              if (est === null) return;
              const v = est.trim() ? parseEstimate(est.trim().replace(/\s+/g, "")) : null;
              if (v !== null || !est.trim()) onEdit({ estimate: v });
              setEst(null);
            }}
            onKeyDown={(e) => {
              stop(e);
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") (setEst(null), e.currentTarget.blur());
            }}
            className="h-8 w-44 min-w-0 border border-hair bg-transparent px-1.5 font-mono text-[13px] hover:border-ink focus:border-ink max-md:h-10 max-md:flex-1"
          />
          <span className="kbd ml-auto">E</span>
        </Field>
        <Field label="Tags">
          {t.tags.map((g) => (
            <span key={g} className="tag-chip flex items-center gap-1">
              <button type="button" onClick={() => onTag(g)}>{`#${g}`}</button>
              <button type="button" aria-label={`Remove tag ${g}`} onClick={() => onEdit({ tags: t.tags.filter((x) => x !== g) })} className="grid size-4 place-items-center">
                <Close size={8} />
              </button>
            </span>
          ))}
          <input
            ref={tagRef}
            aria-label="Add tag"
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              stop(e);
              if (e.key === "Enter" || e.key === ",") (e.preventDefault(), addTag());
              if (e.key === "Backspace" && !newTag && t.tags.length) onEdit({ tags: t.tags.slice(0, -1) });
            }}
            onBlur={addTag}
            placeholder="Add tag"
            className="h-7 w-24 min-w-0 flex-1 bg-transparent font-mono text-[12.5px] outline-none placeholder:text-muted"
          />
          <span className="kbd">T</span>
        </Field>
        <Field label="Priority">
          <div role="radiogroup" aria-label="Priority" className="task-priority flex border border-ink font-mono text-[12px]">
            {(["None", "!", "!!", "!!!"] as const).map((label, i) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={t.priority === i}
                onClick={() => onEdit({ priority: i as Priority })}
                className="h-7 min-w-9 border-r border-ink px-2 last:border-r-0 aria-checked:bg-ink aria-checked:text-paper max-md:h-10 max-md:min-w-12"
              >
                {label}
              </button>
            ))}
          </div>
          <span className="kbd ml-auto">0–3</span>
        </Field>
      </div>
  );
}
