import { modKey } from "../platform";
import { shortDate } from "./dates";
import { Collapse } from "./pixels";
import type { TasksAppModel } from "./useTasksAppController";
export function TasksWorkspace({ model: __screenModel, title, body, wide, openQuick }: { model: TasksAppModel; title: string; body: React.ReactNode; wide: boolean; openQuick: () => void }) {
  const {
    day,
    view,
    collapsed,
    setCollapsed,
    setPalette,
    setWeekly,
  } = __screenModel;
  return (
<div className="flex min-w-0 flex-1 flex-col">
        <header className="workspace-header flex min-h-[52px] flex-none flex-wrap items-center gap-3 border-b border-hair px-7 py-2 max-lg:px-5">
          {collapsed && (
            <button type="button" aria-label="Show sidebar" onClick={() => setCollapsed(false)} className="-ml-2 grid size-8 place-items-center text-muted hover:text-ink">
              <Collapse />
            </button>
          )}
          <span className="text-[14px] font-semibold">{title}</span>
          <span className="font-mono text-[12px] text-muted">{shortDate(day)}</span>
          <div className="ml-auto flex flex-wrap gap-2.5">
            {view.kind === "logbook" && (
              <button type="button" className="nbtn" onClick={() => setWeekly(true)}>
                Weekly review
              </button>
            )}
            <button type="button" className="nbtn" onClick={() => setPalette(true)}>
              Search <span className="kbd">{modKey} K</span>
            </button>
            <button type="button" className="nbtn solid" onClick={openQuick}>
              New task <span className="kbd">C</span>
            </button>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className={`mx-auto flex w-full flex-col gap-8 px-10 pb-14 pt-9 max-lg:px-6 ${wide ? "max-w-none" : "max-w-[880px]"}`}>{body}</div>
        </main>
      </div>
  );
}
