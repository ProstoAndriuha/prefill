import { useEffect, useState } from "react";
import { durationLabel, dueLabel, timeLabel } from "./dates";
import { Close, Tick } from "./pixels";
import type { Entry, Task } from "./types";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * Focus mode: one task, a timer, its subtasks and a single completion button.
 * If the task has an estimate the timer counts down from it; otherwise it counts up.
 */
export function FocusMode({
  task,
  today,
  onEdit,
  onToggle,
  onClose,
}: {
  task: Entry<Task>;
  today: string;
  onEdit: (patch: Partial<Task>) => void;
  onToggle: () => void;
  onClose: () => void;
}) {
  const t = task.data;
  const done = t.done !== null;
  const estimate = t.estimate && t.estimate > 0 ? t.estimate * 60 : null;
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(!done);
  const [newSub, setNewSub] = useState("");
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!running || finishing) return;
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [running, finishing]);

  const remaining = estimate ? Math.max(0, estimate - elapsed) : elapsed;
  const fraction = estimate ? Math.min(1, elapsed / estimate) : 0;
  const subDone = t.subtasks.filter((s) => s.done).length;

  const toggleSub = (id: string) => onEdit({ subtasks: t.subtasks.map((s) => (s.id === id ? { ...s, done: !s.done } : s)) });
  const addSub = () => {
    const title = newSub.trim();
    if (!title) return;
    onEdit({ subtasks: [...t.subtasks, { id: crypto.randomUUID(), title, done: false }] });
    setNewSub("");
  };
  const complete = () => {
    if (done) {
      onToggle();
      onClose();
      return;
    }
    onToggle();
    setRunning(false);
    setFinishing(true);
    setTimeout(onClose, 900);
  };

  const meta = [
    t.due ? `${dueLabel(t.due, today)}${t.time ? ` · ${timeLabel(t.time)}` : ""}` : null,
    t.estimate ? `Estimate ${durationLabel(t.estimate)}` : null,
    t.priority ? `Priority ${t.priority}` : null,
  ].filter(Boolean);

  return (
    <div className="focus-overlay" role="dialog" aria-modal="true" aria-label={`Focus mode: ${t.title || "Untitled"}`}>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-hair px-4">
        <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted">Focus mode</span>
        <button type="button" onClick={onClose} className="ml-auto grid size-9 place-items-center hover:bg-hair" aria-label="Exit focus mode (Esc)">
          <Close />
        </button>
      </div>
      <div className="mx-auto flex w-full max-w-[620px] flex-1 flex-col justify-center gap-6 px-5 py-8">
        <div>
          <h1 className={`text-[30px] leading-[1.15] font-semibold tracking-[-0.025em] max-md:text-[26px] ${done || finishing ? "struck text-muted" : ""}`}>{t.title || "Untitled"}</h1>
          {meta.length > 0 && <p className="mt-2 font-mono text-[12px] text-muted">{meta.join(" · ")}</p>}
          {t.notes.trim() && <p className="mt-3 text-[14.5px] leading-[1.6] whitespace-pre-wrap text-muted">{t.notes}</p>}
        </div>
        <div className="focus-timer border border-ink bg-card p-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="font-mono text-[11px] text-muted">{estimate ? (remaining === 0 ? "Time is up — wrap up or keep going" : "Time left") : "Elapsed"}</div>
              <div className="mt-1 font-mono text-[54px] leading-none font-semibold tabular-nums max-md:text-[44px]" aria-live="off">
                {mmss(remaining)}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="nbtn solid" onClick={() => setRunning((r) => !r)} disabled={finishing}>
                {running ? "Pause" : remaining === 0 && estimate ? "Keep going" : "Start"}
              </button>
              <button type="button" className="nbtn" onClick={() => (setElapsed(0), setRunning(false))} disabled={finishing}>
                Reset
              </button>
            </div>
          </div>
          {estimate && (
            <div className="mt-4 flex gap-[3px]" role="progressbar" aria-label="Time on this task" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
              {Array.from({ length: 24 }, (_, i) => (
                <span key={i} className={`meter-seg h-2.5 flex-1 border border-ink ${i < Math.round(fraction * 24) ? "on" : "bg-card"}`} />
              ))}
            </div>
          )}
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-[13.5px] font-semibold">Subtasks</h2>
            {t.subtasks.length > 0 && <span className="font-mono text-[12px] text-muted">{`${subDone} of ${t.subtasks.length} done`}</span>}
          </div>
          {t.subtasks.length === 0 ? (
            <p className="text-[13.5px] text-muted">No subtasks yet. Break the task into small steps:</p>
          ) : (
            <ul className="task-card mb-2">
              {t.subtasks.map((s) => (
                <li key={s.id} className="task-row">
                  <button type="button" className="cb" aria-pressed={s.done} aria-label={`${s.done ? "Mark not done: " : "Complete: "}${s.title}`} onClick={() => toggleSub(s.id)}>
                    {s.done && <Tick />}
                  </button>
                  <span className={`min-w-0 flex-1 text-[14.5px] ${s.done ? "struck text-muted" : ""}`}>{s.title}</span>
                </li>
              ))}
            </ul>
          )}
          <form
            className="task-row border border-hair bg-paper"
            onSubmit={(e) => {
              e.preventDefault();
              addSub();
            }}
          >
            <input
              aria-label="Add a subtask"
              placeholder="Add a step…"
              value={newSub}
              onChange={(e) => setNewSub(e.target.value)}
              className="min-w-0 flex-1 bg-transparent py-2 text-[14px] outline-none placeholder:text-muted"
            />
            <button type="submit" className="font-mono text-[12px] underline underline-offset-4 disabled:opacity-40" disabled={!newSub.trim()}>
              Add
            </button>
          </form>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={`nbtn solid h-12 min-w-[190px] justify-center text-[15px] ${finishing ? "opacity-70" : ""}`} onClick={complete} disabled={finishing}>
            {finishing ? "Completed ✓" : done ? "Reopen task" : "Complete task"}
          </button>
          <span className="font-mono text-[12px] text-muted">{finishing ? "Nice work. Back to your day…" : running ? "Timer running" : "Timer paused"}</span>
        </div>
      </div>
    </div>
  );
}
