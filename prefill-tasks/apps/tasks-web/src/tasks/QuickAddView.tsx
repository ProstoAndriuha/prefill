import { QuickAddForm } from "./QuickAddForm";
import { QuickAddPicker } from "./QuickAddPicker";
import type { QuickAddModel } from "./useQuickAddController";

export function QuickAddView({ c }: { c: QuickAddModel }) {
  const {

  } = c;
  return (
<>
      <QuickAddForm c={c} />
      <QuickAddPicker c={c} />
    </>
  );
}
