import { repeatLabel } from "./when";
import { dueLabel, durationLabel, timeLabel } from "./dates";
import { Tick, PriorityBars, Bell, CalendarDays, Hourglass, Paperclip, Repeat } from "./pixels";
import type { RowContext } from "./TaskRow";
import type { Entry, Task } from "./types";
import { CompletionBurst } from "./Celebration";


export function DropHere() {
  return <div className="task-drop-here mb-2 flex h-10 items-center justify-center border border-dashed border-ink font-mono text-[11.5px] text-muted">Drop here</div>;
}

export function Card({ task, ctx, lifted, ...rest }: { task: Entry<Task>; ctx: RowContext; lifted?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  const t = task.data;
  const done = t.done !== null;
  const justDone = done && ctx.recent.has(task.id);
  const late = !done && t.due !== null && t.due < ctx.today;
  const subDone = t.subtasks.filter((s) => s.done).length;
  const selected = ctx.selected === task.id;
  return (
    <div
      data-card={task.id}
      data-done={done}
      data-just-done={justDone || undefined}
      role="button"
      tabIndex={0}
      aria-label={t.title || "Untitled"}
      onKeyDown={(e) => {
        if (e.key === "Enter") ctx.onOpen(task.id);
        if (e.key === " ") (e.preventDefault(), ctx.onToggle(task.id));
      }}
      onFocus={() => ctx.onSelect(task.id)}
      className={`board-card cursor-grab select-none border border-ink bg-card px-3 py-2.5 text-left [-webkit-touch-callout:none] ${done ? "bg-paper" : ""} ${lifted ? "shadow-[4px_4px_0_var(--color-ink)]" : "hover:shadow-[2px_2px_0_var(--color-ink)]"} ${selected ? "outline outline-2 outline-offset-1 outline-ink" : ""}`}
      {...rest}
    >
      <div className="flex items-start gap-2.5 pr-7">
        <span className="relative mt-[2px] flex flex-none items-center justify-center">
          <button
            type="button"
            data-nodrag
            onKeyDown={(e) => e.stopPropagation()}
            aria-label={`${done ? "Reopen" : "Complete"} ${t.title || "task"}`}
            aria-pressed={done}
            className="cb small"
            onClick={(e) => (e.stopPropagation(), ctx.onToggle(task.id))}
          >
            {done && <Tick />}
          </button>
          {justDone && <CompletionBurst variant="card" />}
        </span>
        <span className={`min-w-0 flex-1 break-words text-[14px] leading-[1.35] ${done ? "struck" : ""}`}>{t.title || "Untitled"}</span>
      </div>
      {(t.priority || t.repeat || t.remind !== null || t.tags.length > 0 || t.due || t.subtasks.length > 0 || t.estimate || t.files.length > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-[26px] font-mono text-[11px] text-muted">
          {t.due && (
            <span className={`meta-pill due ${late ? "late" : ""}`} title={`Due ${dueLabel(t.due, ctx.today)}`}>
              <CalendarDays size={11} />
              {late ? `Overdue · ${dueLabel(t.due, ctx.today)}` : dueLabel(t.due, ctx.today)}
            </span>
          )}
          {t.time && (
            <span className="meta-pill time" title="Scheduled time">
              {timeLabel(t.time)}
            </span>
          )}
          {t.priority > 0 && (
            <span className="meta-pill priority" data-level={t.priority} title={`Priority ${t.priority} of 3`}>
              <PriorityBars level={t.priority} size={11} />P{t.priority}
            </span>
          )}
          {t.remind !== null && (
            <span className="meta-pill reminder" title="Has a reminder">
              <Bell size={11} />
            </span>
          )}
          {t.repeat && (
            <span className="meta-pill repeat" title={`Repeats ${repeatLabel(t.repeat, t.due)}`}>
              <Repeat size={11} />
            </span>
          )}
          {t.estimate ? (
            <span className="meta-pill estimate" title={`Estimate ${durationLabel(t.estimate)}`}>
              <Hourglass size={11} />
              {durationLabel(t.estimate).replace(" min", "m")}
            </span>
          ) : null}
          {t.subtasks.length > 0 && (
            <span className="meta-pill" title="Subtasks">
              {`${subDone}/${t.subtasks.length}`}
            </span>
          )}
          {t.files.length > 0 && (
            <span className="meta-pill" title="Attached files">
              <Paperclip size={11} />
              {t.files.length}
            </span>
          )}
          {!ctx.hideTags && t.tags.map((g) => <span key={g} className="meta-pill tag">{`#${g}`}</span>)}
        </div>
      )}
    </div>
  );
}
