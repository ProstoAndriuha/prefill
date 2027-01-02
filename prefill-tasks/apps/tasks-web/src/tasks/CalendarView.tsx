import { CalendarHeader, CalendarMonth } from "./CalendarParts";
import { TaskCalendarGrid } from "./TaskCalendarGrid";
import type { CalendarModel } from "./useCalendarController";

export function CalendarView({ c }: { c: CalendarModel }) {
  const {
    status,
  } = c;
  return (
<>
      <CalendarHeader c={c} />
      {c.mode === "month" ? <CalendarMonth c={c} /> : <>
      <p role="status" className="-mt-4 h-4 empty:hidden font-mono text-[12px] text-muted max-md:px-4">
        {status}
      </p>
      <TaskCalendarGrid c={c} />
      </>}
    </>
  );
}
