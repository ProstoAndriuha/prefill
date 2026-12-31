import { burstOn } from "../../../../../prefill-web/src/shared/celebrate";
import { useAppMenu } from "../AppRail";
import type { ColumnControls } from "./Columns";
import { useEffect, useRef, useState } from "react";
import { longDate } from "./dates";
import { Chevron, Down, Plus, Swatch } from "./pixels";
import { TaskRow, type RowContext } from "./TaskRow";
import { PATTERNS, type Entry, type List, type Task } from "./types";
import { bySection, minutesLeft, type ListView, type TodayView } from "./views";
import { durationLabel } from "./dates";
import type { Section } from "./types";
import { BlankArt, DoneArt, Empty, InboxArt, TodayArt } from "./Empty";

/** The day meter: one square per task for today, filled as they get done. Click it to review completed tasks. */
export function Meter({ total, finished, small, onReview }: { total: number; finished: number; small?: boolean; onReview?: () => void }) {
  const [pulse, setPulse] = useState(0);
  const prev = useRef(finished);
  useEffect(() => {
    if (finished > prev.current) {
      setPulse(finished);
      const t = setTimeout(() => setPulse(0), 280);
      prev.current = finished;
      return () => clearTimeout(t);
    }
    prev.current = finished;
  }, [finished]);
  if (total === 0) return null;
  const shown = Math.min(total, 30);
  const filled = Math.round((finished / total) * shown);
  const size = small ? "size-2.5" : "size-4";
  const segs = Array.from({ length: shown }, (_, i) => (
    <span key={i} className={`meter-seg ${size} border border-ink ${i < filled ? "on" : "bg-card"} ${i === pulse - 1 ? "pop" : ""}`} />
  ));
  if (onReview) {
    return (
      <button
        type="button"
        onClick={onReview}
        title="Review completed tasks"
        aria-label={`${finished} of ${total} done today. Show completed tasks`}
        className="flex min-h-8 flex-wrap justify-end gap-[3px] p-1 hover:bg-hair/60 max-md:justify-start"
      >
        {segs}
      </button>
    );
  }
  return (
    <div role="img" aria-label={`${finished} of ${total} done today`} className="flex flex-wrap justify-end gap-[3px] max-md:justify-start">
      {segs}
    </div>
  );
}

function Group({ id, title, count, action, children }: { id?: string; title?: string; count?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id}>
      {title && (
        <h2 className="mb-2 flex items-center gap-2 text-[13px] font-semibold max-md:mb-0 max-md:border-b max-md:border-hair max-md:px-4 max-md:pb-1.5 max-md:pt-3.5 max-md:font-mono max-md:text-[12px] max-md:font-normal max-md:text-muted">
          {title}
          {count && <span className="font-mono font-normal text-muted">{count}</span>}
          {action && <span className="ml-auto">{action}</span>}
        </h2>
      )}
      <div className="task-card">{children}</div>
    </section>
  );
}

function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="task-row w-full text-left text-[14px] text-muted hover:text-ink max-md:hidden">
      <Plus />
      {label}
      <span className="ml-auto">
        <span className="kbd text-muted">C</span>
      </span>
    </button>
  );
}

function DoneToggle({ tasks, ctx, label }: { tasks: Entry<Task>[]; ctx: RowContext; label: string }) {
  const [open, setOpen] = useState(false);
  if (!tasks.length) return null;
  return (
    <div className="max-md:px-4">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex h-7 items-center gap-2 font-mono text-[12px] text-muted hover:text-ink">
        <Down className={`transition-transform ${open ? "" : "-rotate-90"}`} />
        {label}
      </button>
      {open && (
        <div className="task-card mt-2.5 max-md:-mx-4">
          {tasks.map((t) => (
            <TaskRow key={t.id} task={t} ctx={ctx} />
          ))}
        </div>
      )}
    </div>
  );
}

export function Heading({ title, sub, right, swatch }: { title: string; sub?: string; right?: React.ReactNode; swatch?: number }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-6 max-md:gap-2 max-md:px-4">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2.5 text-[28px] font-semibold tracking-[-.02em] max-md:text-[26px]">
          {swatch !== undefined && <Swatch pattern={PATTERNS[swatch % PATTERNS.length]} size={18} />}
          <span className="truncate">{title}</span>
        </h1>
        {sub && <p className="mt-2 font-mono text-[13px] text-muted max-md:text-[12px]">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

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

export function ListScreen({
  title,
  sub,
  swatch,
  v,
  ctx,
  onAdd,
  addLabel,
  empty,
  headerRight,
  sections = [],
  controls,
  onAddIn,
}: {
  title: string;
  sub: string;
  swatch?: number;
  v: ListView;
  ctx: RowContext;
  onAdd: () => void;
  addLabel: string;
  empty: "inbox" | "list" | "tag";
  headerRight?: React.ReactNode;
  /** The list's sections, shown as headings. */
  sections?: Section[];
  controls?: ColumnControls;
  onAddIn?: (section: string) => void;
}) {
  return (
    <>
      <Heading title={title} sub={sub} swatch={swatch} right={headerRight} />
      {v.open.length === 0 && !sections.length ? (
        empty === "inbox" ? (
          <Empty art={<InboxArt />} title="Inbox zero" text="Anything you add without a list lands here. Sort it into a list when you have a minute." action={<button type="button" className="nbtn solid" onClick={onAdd}>New task <span className="kbd">C</span></button>} />
        ) : empty === "list" ? (
          <Empty art={<BlankArt />} title="Nothing open here" text="Add the first task, or bring one in from the Inbox. Keep the list for what matters now." action={<button type="button" className="nbtn solid" onClick={onAdd}>Add a task <span className="kbd">Shift</span><span className="kbd">C</span></button>} />
        ) : (
          <Empty art={<BlankArt />} title="No open tasks with this tag" text="Type #tag in a task's title to tag it, and everything with that tag gathers here." />
        )
      ) : sections.length > 0 ? (
        bySection(v.open, sections).map(({ section, tasks }) => {
          const openCount = tasks.filter((t) => t.data.done === null).length;
          const doneCount = tasks.length - openCount;
          return (
            <Group
              id={"section-" + section!.id}
              key={section!.id}
              action={controls?.options(section)}
              title={section!.name || "Untitled section"}
              count={`${openCount} open${doneCount ? ` · ${doneCount} done` : ""}${minutesLeft(tasks) ? ` · ${durationLabel(minutesLeft(tasks))} left` : ""}`}
            >
              {tasks.map((t) => (
                <TaskRow key={t.id} task={t} ctx={ctx} />
              ))}
              <AddRow label={`Add to ${section!.name || "this section"}`} onClick={() => (onAddIn ? onAddIn(section!.id) : onAdd())} />
            </Group>
          );
        })
      ) : (
        <Group>
          {v.open.map((t) => (
            <TaskRow key={t.id} task={t} ctx={ctx} />
          ))}
          <AddRow label={addLabel} onClick={onAdd} />
        </Group>
      )}
      <DoneToggle tasks={v.done} ctx={ctx} label={`${v.done.length} completed`} />
    </>
  );
}

/** Phones: the Lists tab, every list with its count, and all tags. */
export function ListsScreen({
  lists,
  counts,
  tags,
  tagCounts,
  onOpen,
  onAddList,
  onOpenTag,
}: {
  lists: Entry<List>[];
  counts: Map<string, number>;
  tags: string[];
  tagCounts: Map<string, number>;
  onOpen: (id: string) => void;
  onAddList: (name: string) => void;
  onOpenTag: (name: string) => void;
}) {
  const [name, setName] = useState("");
  return (
    <>
      <Heading title="Lists" sub="Open a list to switch between List and Board." />
      <div className="task-card">
        {lists.map((l) => (
          <button key={l.id} type="button" onClick={() => onOpen(l.id)} className="task-row w-full text-left text-[15px]">
            <Swatch pattern={PATTERNS[l.data.pattern % PATTERNS.length]} size={18} />
            <span className="min-w-0 flex-1 truncate">{l.data.name || "Untitled list"}</span>
            <span className="text-[13px] text-muted">{l.data.layout === "board" ? "Board" : "List"} · {counts.get(l.id) ?? 0}</span>
            <Chevron />
          </button>
        ))}
        <form
          className="task-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) onAddList(name.trim());
            setName("");
          }}
        >
          <Plus />
          <input aria-label="New list" value={name} onChange={(e) => setName(e.target.value)} placeholder="New list" enterKeyHint="done" className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none" />
          <button type="submit" className="nbtn solid disabled:opacity-40" disabled={!name.trim()}>Create</button>
        </form>
      </div>
      {tags.length > 0 && (
        <>
          <h2 className="mb-2 flex items-center gap-2 text-[13px] font-semibold max-md:mb-0 max-md:border-b max-md:border-hair max-md:px-4 max-md:pb-1.5 max-md:pt-3.5 max-md:font-mono max-md:text-[12px] max-md:font-normal max-md:text-muted">
            Tags
          </h2>
          <div className="task-card">
            {tags.map((t) => (
              <button key={t} type="button" onClick={() => onOpenTag(t)} className="task-row w-full text-left text-[15px]">
                <span aria-hidden className="w-3.5 flex-none text-center font-mono text-[13px] font-semibold">
                  #
                </span>
                <span className="min-w-0 flex-1 truncate">{t}</span>
                <span className="font-mono text-[12px] text-muted">{tagCounts.get(t) ?? ""}</span>
                <Chevron />
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}
