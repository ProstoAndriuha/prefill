import { DatePicker } from "./DatePicker";
import type { QuickAddModel } from "./useQuickAddController";
export function QuickAddPicker({ c }: { c: QuickAddModel }) {
  const {
    today,
    remindDefault,
    picking,
    setPicking,
    parsed,
    current,
    apply,
  } = c;
  return (
<>{picking && (
        <DatePicker
          title={parsed.title}
          today={today}
          initial={current}
          focus={picking}
          remindDefault={remindDefault}
          onClose={() => setPicking(null)}
          onSet={apply}
        />
      )}</>
  );
}
