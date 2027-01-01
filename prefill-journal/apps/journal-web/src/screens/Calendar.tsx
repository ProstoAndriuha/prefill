import { useCalendarController } from "./useCalendarController";
import { CalendarView } from "./CalendarView";
export { seriesList, type MoodLookup } from "./useCalendarController";

export function Calendar(props: Parameters<typeof useCalendarController>[0]) {
  const controller = useCalendarController(props);
  if (!controller || !("__model" in controller)) return controller;
  return <CalendarView c={controller} />;
}

export * from "./useCalendarController";
