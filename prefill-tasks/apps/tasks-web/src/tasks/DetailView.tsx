import { TaskDetailHeading } from "./TaskDetailHeading";
import { TaskDetailFields } from "./TaskDetailFields";
import { TaskDetailFiles } from "./TaskDetailFiles";
import { TaskDetailNotes } from "./TaskDetailNotes";
import type { DetailModel } from "./useDetailController";

export function DetailView({ c }: { c: DetailModel }) {
  const {
    phone,
  } = c;
  return (
<aside aria-label="Task detail" className={phone ? "flex min-h-0 flex-1 flex-col overflow-y-auto bg-paper" : "flex h-full w-[400px] flex-none flex-col overflow-y-auto border-l border-ink bg-card"}>
      <TaskDetailHeading c={c} />

      <TaskDetailFields c={c} />


      <TaskDetailFiles c={c} />

      <TaskDetailNotes c={c} />
    </aside>
  );
}
