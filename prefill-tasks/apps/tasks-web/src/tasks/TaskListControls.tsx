import { useEffect, useRef, useState } from "react";
import { Down, Plus, Swatch } from "./pixels";
import { TaskRow, type RowContext } from "./TaskRow";
import { PATTERNS, type Entry, type Task } from "./types";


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

export function Group({ id, title, count, action, children }: { id?: string; title?: string; count?: string; action?: React.ReactNode; children: React.ReactNode }) {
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

export function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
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

export function DoneToggle({ tasks, ctx, label }: { tasks: Entry<Task>[]; ctx: RowContext; label: string }) {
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
