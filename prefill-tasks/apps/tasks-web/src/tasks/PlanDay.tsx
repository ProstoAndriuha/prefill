import { Check } from "./PlanCheck";
import { useMemo, useState } from "react";
import { TaskDialog } from "./TaskDialog";
import { addDays, dueLabel, durationLabel, timeLabel } from "./dates";
import { parseHM, planDay, toHM, type PlanPrefs } from "./plan";
import type { Entry, List, Prefs, Task } from "./types";
import { STARTS, ENDS, LUNCH_TIMES, LUNCH_MINUTES, BREAK_MINUTES, roundUp30 } from "./planOptions";

/**
 * Plan my day: pick tasks and lay them out inside the working day.
 * Fixed appointments and lunch block time, the working window keeps work inside the day, and
 * anything that does not fit rolls over to tomorrow instead of being scheduled late at night.
 */
export function PlanDay({
  tasks,
  lists,
  today,
  prefs,
  onSchedule,
  onPrefs,
  onClose,
}: {
  tasks: Entry<Task>[];
  lists: Entry<List>[];
  today: string;
  prefs: Prefs;
  onSchedule: (id: string, due: string, time: string) => void;
  onPrefs: (patch: Partial<Prefs>) => void;
  onClose: () => void;
}) {
  const listName = (id: string) => (id ? (lists.find((l) => l.id === id)?.data.name ?? "List") : "Inbox");
  const candidates = useMemo(
    () =>
      tasks
        .filter((t) => t.data.done === null && (t.data.due === null || t.data.due <= today))
        .sort((a, b) => {
          const ad = a.data.due ?? "9999";
          const bd = b.data.due ?? "9999";
          if (ad !== bd) return ad < bd ? -1 : 1;
          if (a.data.time && b.data.time && a.data.time !== b.data.time) return a.data.time < b.data.time ? -1 : 1;
          if (a.data.time && !b.data.time) return -1;
          if (!a.data.time && b.data.time) return 1;
          return a.data.order - b.data.order;
        }),
    [tasks, today],
  );
  const [picked, setPicked] = useState<Set<string>>(() => new Set(candidates.filter((t) => t.data.due !== null).map((t) => t.id)));
  const [plan, setPlan] = useState<PlanPrefs>(() => ({
    workStart: prefs.workStart ?? "09:00",
    workEnd: prefs.workEnd ?? "17:30",
    lunch: prefs.lunch === undefined ? "12:30" : prefs.lunch,
    lunchMin: prefs.lunchMin ?? 30,
    breakMin: prefs.breakMin ?? 10,
  }));
  const updatePlan = (patch: Partial<PlanPrefs>) => {
    const next = { ...plan, ...patch };
    setPlan(next);
    onPrefs(patch as Partial<Prefs>);
  };

  const ws = parseHM(plan.workStart) ?? 9 * 60;
  let we = parseHM(plan.workEnd) ?? 17 * 60 + 30;
  if (we <= ws) we += 24 * 60;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  // After the working day is over, plan the next one rather than placing work in the past.
  const dayOver = nowMin >= Math.min(we, 24 * 60);
  const baseDay = dayOver ? addDays(today, 1) : today;
  const startMin = !dayOver && nowMin > ws ? Math.min(roundUp30(nowMin), Math.max(ws, we - 30)) : ws;

  // Tasks already given a time today are fixed appointments; they block the day and stay put.
  const fixedToday = dayOver
    ? []
    : tasks.filter((t) => t.data.done === null && t.data.due === today && t.data.time).map((t) => ({ start: parseHM(t.data.time) ?? 0, end: (parseHM(t.data.time) ?? 0) + Math.max(15, t.data.estimate ?? 30) }));
  const pickedInputs = candidates
    .filter((t) => picked.has(t.id))
    .map((t) => ({ id: t.id, estimate: t.data.estimate, time: dayOver ? null : t.data.time }));
  const result = useMemo(() => planDay(baseDay, pickedInputs, fixedToday, plan, startMin), [baseDay, pickedInputs, fixedToday, plan, startMin]);
  const slotOf = new Map(result.slots.map((s) => [s.id, s]));
  const titleOf = (id: string) => tasks.find((t) => t.id === id)?.data.title || "Untitled";

  const todaySlots = result.slots.filter((s) => s.day === baseDay);
  const overflowSlots = result.slots.filter((s) => s.day !== baseDay);
  const overflowDays = [...new Set(overflowSlots.map((s) => s.day))].sort();
  // Labels are always relative to the real today, so "Tomorrow" never turns into the day after.
  const overflowLabel = overflowDays.length ? dueLabel(overflowDays[0], today) : "";
  const totalPlanned = pickedInputs.reduce((n, t) => n + Math.max(15, t.estimate ?? 30), 0);
  const lunchBlock = (() => {
    const start = parseHM(plan.lunch);
    const min = Math.max(0, plan.lunchMin ?? 0);
    if (start === null || min <= 0) return null;
    const windowEnd = Math.min(we, 24 * 60);
    if (start < ws || start >= windowEnd) return null;
    return { start, end: Math.min(start + min, windowEnd) };
  })();
  const windowEnd = Math.min(we, 24 * 60);
  const span = Math.max(1, windowEnd - ws);
  const pct = (min: number) => `${Math.max(0, Math.min(100, ((min - ws) / span) * 100))}%`;
  const widthPct = (from: number, to: number) => `${Math.max(0.8, Math.min(100, ((to - from) / span) * 100))}%`;

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const apply = () => {
    if (!picked.size || result.unplaced.length) return;
    for (const slot of result.slots) onSchedule(slot.id, slot.day, toHM(slot.start));
    onClose();
  };

  return (
    <TaskDialog label="Plan my day" width="max-w-[640px]" onClose={onClose}>
      <div className="flex items-center justify-between border-b border-hair px-4 py-2.5">
        <strong className="text-[15px]">Plan my day</strong>
        <button type="button" aria-label="Close" onClick={onClose} className="size-9 text-xl">
          ×
        </button>
      </div>
      <div className="flex flex-col gap-3 px-4 py-4">
        <p className="text-[13.5px] leading-[1.5] text-muted">
          Pick the tasks you want to do. They are laid out around fixed appointments and lunch, inside your working hours, using their estimates (30 minutes when a task has none).
        </p>
        <div className="plan-prefs">
          <label>
            Start
            <select aria-label="Working day starts" value={plan.workStart} onChange={(e) => updatePlan({ workStart: e.target.value })}>
              {STARTS.map((s) => (
                <option key={s} value={s}>
                  {timeLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Finish by
            <select aria-label="Working day finishes" value={plan.workEnd} onChange={(e) => updatePlan({ workEnd: e.target.value })}>
              {ENDS.map((s) => (
                <option key={s} value={s}>
                  {timeLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Lunch
            <select aria-label="Lunch time" value={plan.lunch ?? "none"} onChange={(e) => updatePlan({ lunch: e.target.value === "none" ? null : e.target.value })}>
              <option value="none">No lunch break</option>
              {LUNCH_TIMES.map((s) => (
                <option key={s} value={s}>
                  {timeLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label>
            for
            <select aria-label="Lunch length" value={plan.lunchMin} disabled={plan.lunch === null} onChange={(e) => updatePlan({ lunchMin: Number(e.target.value) })}>
              {LUNCH_MINUTES.map((m) => (
                <option key={m} value={m}>
                  {m} min
                </option>
              ))}
            </select>
          </label>
          <label>
            Break
            <select aria-label="Break between tasks" value={plan.breakMin} onChange={(e) => updatePlan({ breakMin: Number(e.target.value) })}>
              {BREAK_MINUTES.map((m) => (
                <option key={m} value={m}>
                  {m ? `${m} min` : "None"}
                </option>
              ))}
            </select>
          </label>
          <span className="plan-total">
            {dayOver ? `Working day over · planning ${dueLabel(baseDay, today)}` : `${durationLabel(totalPlanned)} selected · ${timeLabel(toHM(ws))}–${timeLabel(toHM(windowEnd))}`}
          </span>
        </div>

        {picked.size > 0 && (
          <div className="plan-preview">
            <div className="plan-preview-head">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Preview · {dueLabel(baseDay, today)}</span>
              <span className="font-mono text-[11px] text-muted">
                {durationLabel(totalPlanned - result.overflowMinutes)} on {dueLabel(baseDay, today).toLowerCase() === "today" ? "today" : dueLabel(baseDay, today)}
                {result.overflowMinutes > 0 ? ` · ${durationLabel(result.overflowMinutes)} → ${overflowLabel}` : ""}
              </span>
            </div>
            <div className="plan-timeline" role="img" aria-label={`Timeline from ${timeLabel(toHM(ws))} to ${timeLabel(toHM(windowEnd))}`}>
              <div className="plan-track">
                {lunchBlock && <span className="plan-block plan-lunch" style={{ left: pct(lunchBlock.start), width: widthPct(lunchBlock.start, lunchBlock.end) }} title={`Lunch ${timeLabel(toHM(lunchBlock.start))}–${timeLabel(toHM(lunchBlock.end))}`} />}
                {fixedToday.map((b, i) => (
                  <span key={`f${i}`} className="plan-block plan-appt" style={{ left: pct(b.start), width: widthPct(b.start, b.end) }} title={`Fixed appointment ${timeLabel(toHM(b.start))}–${timeLabel(toHM(b.end))}`} />
                ))}
                {todaySlots.map((s) => (
                  <span
                    key={s.id}
                    className={`plan-block plan-task${s.fixed ? " plan-appt" : ""}`}
                    style={{ left: pct(s.start), width: widthPct(s.start, s.end) }}
                    title={`${timeLabel(toHM(s.start))}–${timeLabel(toHM(s.end))} · ${titleOf(s.id)}`}
                  >
                    <i>{titleOf(s.id)}</i>
                  </span>
                ))}
              </div>
              <div className="plan-ticks font-mono">
                <span>{timeLabel(toHM(ws))}</span>
                <span>{timeLabel(toHM(ws + Math.round(span / 2)))}</span>
                <span>{timeLabel(toHM(windowEnd))}</span>
              </div>
            </div>
            {overflowSlots.length > 0 && (
              <div className="plan-later">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Rolls over</span>
                <ul>
                  {overflowSlots.map((s) => (
                    <li key={s.id}>
                      <b className="font-mono">{dueLabel(s.day, today)} {timeLabel(toHM(s.start))}–{timeLabel(toHM(s.end))}</b>
                      <span className="truncate">{titleOf(s.id)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {result.pastMidnight && (
          <p role="alert" className="plan-warn">
            This working window runs past midnight. Tasks that do not fit before 00:00 roll over to the next day instead of being scheduled after midnight.
          </p>
        )}
        {result.overflowMinutes > 0 && (
          <p role="status" className="plan-warn">
            Not everything fits before {timeLabel(toHM(windowEnd))}: {overflowSlots.length} {overflowSlots.length === 1 ? "task" : "tasks"} ({durationLabel(result.overflowMinutes)}) move to {overflowLabel}.
          </p>
        )}
        {result.unplaced.length > 0 && (
          <p role="alert" className="plan-warn">
            {result.unplaced.length} {result.unplaced.length === 1 ? "task" : "tasks"} could not be placed within a week. Make the day longer or deselect a task.
          </p>
        )}

        <ul className="border border-hair plan-list">
          {candidates.length === 0 && <li className="px-3 py-4 text-[13.5px] text-muted">Nothing is due today or overdue. Add a task first.</li>}
          {candidates.map((t) => {
            const on = picked.has(t.id);
            const slot = slotOf.get(t.id);
            const late = t.data.due !== null && t.data.due < today;
            return (
              <li key={t.id} className="border-b border-hair last:border-b-0">
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-paper">
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(t.id)} />
                  <span aria-hidden className={`grid size-[18px] flex-none place-items-center border border-ink ${on ? "bg-[var(--brand)]" : "bg-card"}`}>
                    {on && <Check />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[14px] ${on ? "" : "text-muted"}`}>{t.data.title || "Untitled"}</span>
                    <span className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
                      <span>{t.data.due ? (late ? `Overdue · ${dueLabel(t.data.due, today)}` : dueLabel(t.data.due, today)) : "No date"}</span>
                      <span>· {listName(t.data.list)}</span>
                      <span>· {durationLabel(Math.max(15, t.data.estimate ?? 30))}</span>
                      {!dayOver && t.data.time ? <span>· fixed at {timeLabel(t.data.time)}</span> : null}
                    </span>
                  </span>
                  {slot ? (
                    <span className={`plan-slot ${slot.day !== baseDay ? "plan-slot-later" : ""}`}>
                      {slot.day !== baseDay ? `${dueLabel(slot.day, today)} ` : ""}
                      {slot.fixed ? `Fixed ${timeLabel(toHM(slot.start))}` : `${timeLabel(toHM(slot.start))}–${timeLabel(toHM(slot.end))}`}
                    </span>
                  ) : (
                    <span className="shrink-0 font-mono text-[11px] text-muted">not planned</span>
                  )}
                </label>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hair px-4 py-3">
        <button type="button" className="nbtn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="nbtn solid" disabled={!picked.size || result.unplaced.length > 0} onClick={apply}>
          Plan {picked.size ? `${picked.size} ${picked.size === 1 ? "task" : "tasks"}` : "my day"}
        </button>
      </div>
    </TaskDialog>
  );
}
