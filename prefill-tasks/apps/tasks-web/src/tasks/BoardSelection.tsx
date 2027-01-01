import { TaskDialog } from "./TaskDialog";
import { Card } from "./BoardCard";
import type { BoardModel } from "./useBoardController";
export function BoardSelection({ c }: { c: BoardModel }) {
  const {
    sections,
    ctx,
    onMove,
    onDelete,
    onDuplicate,
    onSchedule,
    columns,
    drag,
    setMenu,
    confirm,
    setConfirm,
    selected,
    action,
    dragging,
  } = c;
  return (
<>{selected && (
        <TaskDialog label="Task actions" onClose={() => setMenu(null)}>
          <h2 className="break-words border-b border-hair p-4 font-semibold">{selected.data.title}</h2>
          {confirm ? (
            <div className="p-4">
              <p>Delete this task?</p>
              <div className="mt-4 flex justify-end gap-2">
                <button className="nbtn" onClick={() => setMenu(null)}>
                  Cancel
                </button>
                <button
                  className="nbtn solid"
                  onClick={() => {
                    setMenu(null);
                    onDelete(selected.id);
                  }}
                >
                  Delete task
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                className={action}
                onClick={() => {
                  setMenu(null);
                  ctx.onOpen(selected.id);
                }}
              >
                Edit task
              </button>
              <button
                className={action}
                onClick={() => {
                  setMenu(null);
                  ctx.onToggle(selected.id);
                }}
              >
                {selected.data.done === null ? "Complete task" : "Reopen task"}
              </button>
              <button
                className={action}
                onClick={() => {
                  setMenu(null);
                  onSchedule(selected.id);
                }}
              >
                Schedule
              </button>
              {sections.length > 0 && (
                <label className="flex items-center gap-3 px-4 py-2 text-sm">
                  Move to
                  <select
                    aria-label="Move to"
                    className="h-10 min-w-0 flex-1 border border-hair bg-card px-2"
                    value={columns.find((c) => c.tasks.includes(selected))?.section?.id}
                    onChange={(e) => {
                      onMove(selected.id, e.target.value, 0);
                      setMenu(null);
                      document.getElementById("section-" + e.target.value)?.scrollIntoView({ block: "nearest", inline: "nearest" });
                    }}
                  >
                    {sections.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                className={action}
                onClick={() => {
                  setMenu(null);
                  onDuplicate(selected.id);
                }}
              >
                Duplicate
              </button>
              <button className={action} onClick={() => setConfirm(true)}>
                Delete task
              </button>
              <button className={action + " border-t border-hair"} onClick={() => setMenu(null)}>
                Cancel
              </button>
            </>
          )}
        </TaskDialog>
      )}
      {dragging && drag && (
        <div aria-hidden className="task-drag-lift pointer-events-none fixed z-50 rotate-[1.5deg]" style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.w }}>
          <Card task={dragging} ctx={ctx} lifted />
        </div>
      )}</>
  );
}
