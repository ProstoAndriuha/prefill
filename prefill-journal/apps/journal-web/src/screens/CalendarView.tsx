import { CalendarControls } from "./CalendarControls";
import { CalendarSummary } from "./CalendarSummary";
import { CalendarDates } from "./CalendarDates";
import type { CalendarModel } from "./useCalendarController";

export function CalendarView({ c }: { c: CalendarModel }) {
  const {

  } = c;
  return (
<div className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-4 py-8 sm:px-8 md:py-10">
      <CalendarControls c={c} />

      <CalendarSummary c={c} />

      <CalendarDates c={c} />
    </div>
  );
}
