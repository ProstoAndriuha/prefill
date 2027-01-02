import { burstOn } from "../../../../../prefill-web/src/shared/celebrate";
import { useAppMenu } from "../AppRail";
import { useEffect, useRef, useState } from "react";
import { longDate } from "./dates";
import { Down } from "./pixels";
import { TaskRow, type RowContext } from "./TaskRow";
import { type TodayView } from "./views";
import { durationLabel } from "./dates";
import { DoneArt, Empty, TodayArt } from "./Empty";
import { Meter, Group, AddRow, Heading } from "./TaskListControls";

export function TodayScreen({
  v,
  ctx,
  day,
  onAdd,
  onMoveAll,
  onUpcoming,
  onPlan,
  dayHours = 8,
}: {
  v: TodayView;
  ctx: RowContext;
  day: string;
  onAdd: () => void;
  onMoveAll: () => void;
  onUpcoming: () => void;
  /** Opens the Plan my day dialog. */
  onPlan?: () => void;
  /** How many hours the person plans to work in a day, for the workload warning. */
  dayHours?: number;
}) {
  const [doneOpen, setDoneOpen] = useState(false);
  // Rows kept in place by the "Show completed" setting (or the Undo window) stay in these lists,
  // so the tick animation plays and the completed task does not vanish under the pointer.
  const compact = useAppMenu();
  const { openOverdue } = v;
  const openDue = v.due.filter((t) => t.data.done === null);
  const doneOverdue = v.overdue.length - openOverdue.length;
  const doneDue = v.due.length - openDue.length;
  const seen = new Set<string>();
  const completed = [...v.due, ...v.overdue]
    .filter((t) => t.data.done !== null)
    .concat(v.doneEarlier)
    .filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)))
    .sort((a, b) => (b.data.done ?? 0) - (a.data.done ?? 0));
  const open = openDue.length;
  const fresh = v.total === 0 && v.overdue.length === 0;
  // Only show the empty "All done" screen when no completed rows are kept in place.
  const allDone = v.total > 0 && v.overdue.length === 0 && v.due.length === 0 && openDue.length === 0 && openOverdue.length === 0;
  const remaining = openDue.length + openOverdue.length;
  const prior = useRef({ remaining, day, finished: v.finished });
  const sun = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const before = prior.current;
    prior.current = { remaining, day, finished: v.finished };
    if (before.day === day && before.remaining > 0 && !remaining && v.finished > before.finished &&
        completed.some(task => ctx.recent.has(task.id))) {
      burstOn(sun.current, { count: 48, distance: 85, size: 5, colors: ["#e9a23b", "#d96d43", "#4c78a8", "var(--color-live)"] });
    }
  }, [remaining, day, v.finished, ctx.recent, completed]);
  const planned = [...openOverdue, ...openDue].reduce((n, t) => n + (t.data.estimate ?? 0), 0);
  const over = planned > dayHours * 60;
  const reviewDone = () => {
    setDoneOpen(true);
    requestAnimationFrame(() => document.getElementById("today-completed")?.scrollIntoView({ block: "nearest" }));
  };
  return (
    <>
      {compact ? (
        <div className="today-summary">
          <div>
            <h1>Today</h1>
            <p>{longDate(day)}</p>
          </div>
          {v.total > 0 && onPlan && <button type="button" onClick={onPlan}>Plan my day</button>}
          {v.total > 0 && (
            <button className="day-progress" type="button" onClick={reviewDone} aria-label={`${v.finished} of ${v.total} done today. Show completed tasks`}>
              <span><i style={{ width: `${100 * v.finished / v.total}%` }} /></span>
              {v.finished} of {v.total} done
            </button>
          )}
        </div>
      ) : (
        <Heading
          title="Today"
          sub={`${longDate(day)} · encrypted on this device`}
          right={
            v.total > 0 ? (
              <div className="flex flex-col items-end gap-2 max-md:flex-row max-md:flex-wrap max-md:items-center max-md:gap-2.5">
                <div className="flex items-center gap-2">
                  {onPlan && (
                    <button type="button" className="nbtn h-8" onClick={onPlan}>
                      Plan my day
                    </button>
                  )}
                  <Meter total={v.total} finished={v.finished} onReview={reviewDone} />
                </div>
                <span className="font-mono text-[12px] text-muted">{`${v.finished} of ${v.total} done today`}</span>
              </div>
            ) : undefined
          }
        />
      )}
      {planned > 0 && (
        <p className={`-mt-4 font-mono text-[12px] max-md:-mt-2 max-md:px-4 ${over ? "text-ink" : "text-muted"}`} role={over ? "status" : undefined}>
          {over ? `⚠ About ${durationLabel(planned)} of estimates planned — more than your ${dayHours}h day.` : `About ${durationLabel(planned)} of estimates planned.`}
        </p>
      )}
      {v.overdue.length > 0 && (
        <Group
          title="Overdue"
          count={`${openOverdue.length}${doneOverdue ? ` +${doneOverdue} done` : ""}`}
          action={
            openOverdue.length > 0 ? (
              <button type="button" onClick={onMoveAll} className="-my-1 inline-flex h-7 items-center px-0.5 font-mono text-[12px] font-normal text-ink underline underline-offset-4">
                Move all to today
              </button>
            ) : undefined
          }
        >
          {v.overdue.map((t) => (
            <TaskRow key={t.id} task={t} ctx={ctx} />
          ))}
        </Group>
      )}
      {fresh ? (
        <Empty
          art={<TodayArt />}
          title="A clear day."
          text="Nothing is due today. Add a task to get started, or take a look at what's coming up."
          action={
            <>
              <button type="button" className="nbtn solid" onClick={onAdd}>
                Add a task for today <span className="kbd">C</span>
              </button>
              <button type="button" className="nbtn" onClick={onUpcoming}>
                See Upcoming
              </button>
            </>
          }
        />
      ) : allDone ? (
        <Empty
          art={<><TodayArt /><DoneArt /></>}
          celebrate
          title="All done for today"
          text={`${v.finished === 1 ? "One task" : `${v.finished} tasks`} finished. Enjoy the clear desk — anything else can wait for tomorrow.`}
          action={
            <button type="button" className="nbtn" onClick={onUpcoming}>
              See Upcoming
            </button>
          }
        />
      ) : (
        <>
          <Group title="Due today" count={`${open} open${doneDue ? ` · ${doneDue} done` : ""}${openOverdue.length ? ` · ${openOverdue.length} overdue` : ""}`}>
            {v.due.map((t) => (
              <TaskRow key={t.id} task={t} ctx={{ ...ctx, hideDue: true }} />
            ))}
            <AddRow label="Add a task for today" onClick={onAdd} />
            {openDue.length === 0 && v.due.length === 0 && <p className="px-4 py-3 text-[14px] text-muted md:hidden">Nothing due today.</p>}
          </Group>
          {openDue.length === 0 && openOverdue.length === 0 && (v.due.length > 0 || v.overdue.length > 0) && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 font-mono text-[12px] text-muted max-md:-mx-0">
              <span className="today-finished-sun" aria-hidden="true" ref={sun}><TodayArt /></span>
              All done for today. Nice work.
              <button type="button" onClick={onUpcoming} className="text-ink underline underline-offset-4">
                See Upcoming
              </button>
            </p>
          )}
        </>
      )}
      {completed.length > 0 && (
        <section id="today-completed" aria-label="Completed today">
          <button type="button" aria-expanded={doneOpen} onClick={() => setDoneOpen((x) => !x)} className="today-done-toggle">
            <Down className={`transition-transform ${doneOpen ? "" : "-rotate-90"}`} />
            <span>Completed today</span>
            <span className="today-done-count" aria-label={`${completed.length} completed`}>
              {completed.length}
            </span>
          </button>
          {doneOpen && (
            <div className="task-card mt-2.5 max-md:-mx-4">
              {completed.map((t) => (
                <TaskRow key={t.id} task={t} ctx={ctx} />
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}
