import { memo, useEffect, useRef, useState } from "react";
import { dueLabel, durationLabel, timeLabel } from "./dates";
import { Bell, CalendarDays, Clock, FolderSmall, Hourglass, Paperclip, PriorityBars, Repeat, Tick } from "./pixels";
import { repeatLabel } from "./when";
import type { Entry, ShowDone, Task } from "./types";
import { CompletionBurst } from "./Celebration";

export type RowContext = {
  today: string;
  /** The list's name, shown on rows outside their list. Null hides it. */
  listName: (id: string) => string | null;
  /** Ids completed a moment ago, still in place with Undo. */
  recent: ReadonlySet<string>;
  /** How long completed tasks stay visible in place. */
  showDone: ShowDone;
  selected: string | null;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  /** Opens the task's details. */
  onOpen: (id: string) => void;
  onTag: (tag: string) => void;
  /** Hide the due date where the whole group shares it (Today). */
  hideDue?: boolean;
  /** Hide the list where the whole group shares it. */
  hideList?: boolean;
  /** Settings can keep tags off rows; they still show in the details. */
  hideTags?: boolean;
};

export const TaskRow = memo(function TaskRow({ task, ctx }: { task: Entry<Task>; ctx: RowContext }) {
  const t = task.data;
  const done = t.done !== null;
  const justDone = done && ctx.recent.has(task.id);
  const wasDone = useRef(done);
  const [undoing, setUndoing] = useState(false);
  useEffect(() => {
    const undone = wasDone.current && !done;
    wasDone.current = done;
    if (!undone) {
      if (done) setUndoing(false);
      return;
    }
    setUndoing(true);
    const timer = setTimeout(() => setUndoing(false), 220);
    return () => clearTimeout(timer);
  }, [done]);
  const late = !done && t.due !== null && t.due < ctx.today;
  const subDone = t.subtasks.filter((s) => s.done).length;
  const list = ctx.hideList ? null : ctx.listName(t.list);
  return (
    <div
      className="task-row"
      data-selected={ctx.selected === task.id}
      data-done={done}
      data-undoing={undoing && !done || undefined}
      data-task={task.id}
      data-just-done={justDone || undefined}
      onPointerDown={() => ctx.onSelect(task.id)}
    >
      <span className="relative flex flex-none items-center justify-center">
        <button
          type="button"
          className="cb"
          aria-pressed={done}
          aria-label={(done ? "Mark not done: " : "Complete: ") + (t.title || "Untitled")}
          onClick={(e) => {
            e.stopPropagation();
            ctx.onToggle(task.id);
          }}
        >
          {done && <Tick />}
        </button>
        {justDone && <CompletionBurst variant="row" />}
      </span>
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer [overflow-wrap:anywhere] bg-transparent py-2 text-left text-[14.5px] leading-[1.35] md:py-0 max-md:text-[15px]"
        onClick={() => ctx.onOpen(task.id)}
      >
        <span className={justDone ? "strike" : done ? "struck" : undoing ? "unstrike" : ""}>{t.title || "Untitled"}</span>
        {/* On phones the details sit under the title. */}
        <Meta task={task} ctx={ctx} list={list} late={late} subDone={subDone} justDone={justDone} className="mt-1 flex md:hidden" />
      </button>
      <Meta task={task} ctx={ctx} list={list} late={late} subDone={subDone} justDone={justDone} className="hidden md:flex" />
    </div>
  );
});

function Meta({ task, ctx, list, late, subDone, justDone, className }: { task: Entry<Task>; ctx: RowContext; list: string | null; late: boolean; subDone: number; justDone: boolean; className: string }) {
  const t = task.data;
  if (justDone) {
    return (
      <span className={`ml-auto items-center gap-3 font-mono text-[12px] ${className}`}>
        <button type="button" onClick={() => ctx.onToggle(task.id)} className="flex items-center gap-1.5 text-ink">
          Undo <span className="kbd">Z</span>
        </button>
      </span>
    );
  }
  if (t.done !== null) return null;
  const showDue = t.due !== null && (late || !ctx.hideDue);
  return (
    <span className={`items-center gap-1.5 whitespace-nowrap font-mono text-[11.5px] text-muted md:ml-auto max-md:flex-wrap max-md:gap-1.5 ${className}`}>
      {showDue && (
        <span key={t.due} className={`meta-pill due ${late ? "late" : ""}`} title={late ? `Overdue: was due ${dueLabel(t.due!, ctx.today)}` : `Due ${dueLabel(t.due!, ctx.today)}`}>
          <CalendarDays size={11} />
          {late ? `Overdue · ${dueLabel(t.due!, ctx.today)}` : dueLabel(t.due!, ctx.today)}
        </span>
      )}
      {t.time && (
        <span className="meta-pill time" title={`Scheduled for ${timeLabel(t.time)}`}>
          <Clock size={11} />
          {timeLabel(t.time)}
        </span>
      )}
      {t.priority > 0 && (
        <span key={t.priority} className="meta-pill priority" data-level={t.priority} title={`Priority ${t.priority} of 3`}>
          <PriorityBars level={t.priority} size={11} />P{t.priority}
        </span>
      )}
      {t.remind !== null && (
        <span className="meta-pill reminder" title={t.remind === 0 ? "Reminder at the due time" : `Reminder ${t.remind === 1440 ? "the day before" : `${t.remind} min before`}`}>
          <Bell size={11} />
          Reminder
        </span>
      )}
      {t.repeat && (
        <span key={repeatLabel(t.repeat, t.due)} className="meta-pill repeat" title={`Repeats ${repeatLabel(t.repeat, t.due)}`} aria-label="Repeats">
          <Repeat size={11} />
        </span>
      )}
      {t.estimate !== null && t.estimate > 0 && (
        <span className="meta-pill estimate" title={`Estimate ${durationLabel(t.estimate)}`} aria-label={`Estimate ${durationLabel(t.estimate)}`}>
          <Hourglass size={11} />
          {durationLabel(t.estimate).replace(" min", "m")}
        </span>
      )}
      {t.subtasks.length > 0 && (
        <span className="meta-pill" title={`${subDone} of ${t.subtasks.length} subtasks done`}>
          {subDone}/{t.subtasks.length}
        </span>
      )}
      {t.files.length > 0 && (
        <span className="meta-pill" title={t.files.length === 1 ? "1 attached file" : `${t.files.length} attached files`} aria-label={t.files.length === 1 ? "1 file" : `${t.files.length} files`}>
          <Paperclip size={11} />
          {t.files.length}
        </span>
      )}
      {t.place && (
        <span className="meta-pill" title={`Reminder at ${t.place.place.name}`}>
          @ {t.place.place.name}
        </span>
      )}
      {list && (
        <span className="meta-pill" title={`List: ${list}`}>
          <FolderSmall size={11} />
          {list}
        </span>
      )}
      {!ctx.hideTags &&
        t.tags.map((tag) => (
          <button
            key={tag}
            type="button"
            className="meta-pill tag"
            title={`Show everything tagged #${tag}`}
            onClick={(e) => {
              e.stopPropagation();
              ctx.onTag(tag);
            }}
          >
            #{tag}
          </button>
        ))}
    </span>
  );
}
