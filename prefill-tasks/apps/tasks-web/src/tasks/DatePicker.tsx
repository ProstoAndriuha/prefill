import type { Schedule, PickerFocus } from "./useDatePickerState";
import { useDatePickerState } from "./useDatePickerState";
import { DatePickerView } from "./DatePickerView";
export type { Schedule, PickerFocus } from "./useDatePickerState";

export function DatePicker({
  title,
  today,
  initial,
  focus = "date",
  remindDefault = null,
  onSet,
  onClose,
}: {
  title: string;
  today: string;
  initial: Schedule;
  focus?: PickerFocus;
  /** From settings: a task that gets its first time also gets this reminder, unless one was picked. */
  remindDefault?: number | null;
  onSet: (s: Schedule) => void;
  onClose: () => void;
}) {

  const model = useDatePickerState({ title, today, initial, focus, remindDefault, onSet, onClose });
  return <DatePickerView model={model} />;
}
