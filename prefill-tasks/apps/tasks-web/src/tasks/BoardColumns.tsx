import { durationLabel } from "./dates";
import { Plus } from "./pixels";
import { minutesLeft } from "./views";
import { DropHere, Card } from "./BoardCard";
import type { BoardModel } from "./useBoardController";
export function BoardColumns({ c }: { c: BoardModel }) {
  const {
    sections,
    ctx,
    onAdd,
    controls,
    columns,
    drag,
    setMenu,
    setConfirm,
    moving,
    setMoving,
    scroller,
    measureNav,
    colName,
    handlers,
  } = c;
  return (
<div ref={scroller} onScroll={measureNav} className="board-scroll -mx-10 flex scroll-px-10 max-lg:scroll-px-6 max-md:scroll-px-4 snap-x items-start gap-4 overflow-x-auto px-10 pb-4 max-lg:-mx-6 max-lg:px-6 max-md:mx-0 max-md:gap-3 max-md:px-4">
        {columns.map(({ section, tasks: columnTasks }) => {
          const id = section?.id ?? null;
          const over = drag?.over && drag.over.section === id ? drag.over.index : -1;
          let n = 0;
          const left = minutesLeft(columnTasks);
          const openCount = columnTasks.filter((t) => t.data.done === null).length;
          const doneCount = columnTasks.length - openCount;
          return (
            <section
              key={id ?? "all"}
              id={"section-" + id}
              data-target={moving?.to === id}
              data-col={id ?? ""}
              aria-label={colName(id)}
              className="board-column flex min-w-[208px] flex-1 basis-0 snap-start flex-col border border-ink data-[target=true]:outline-2 data-[target=true]:-outline-offset-4 bg-[color-mix(in_srgb,var(--color-ink)_3%,var(--color-paper))] max-md:min-w-[78vw] max-md:max-w-[78vw] max-md:basis-auto max-md:flex-none"
            >
              <div className="flex items-center border-b border-hair px-1 py-1">
                {id && sections.length > 1 && (
                  <span
                    aria-hidden
                    title="Drag to reorder"
                    className="grid h-10 w-6 touch-none cursor-grab select-none place-items-center text-muted"
                    onPointerDown={(e) => {
                      if (e.button === 0) {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setMoving({ from: id, to: id });
                      }
                    }}
                    onPointerMove={(e) => {
                      if (!moving) return;
                      const to = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-col]")?.dataset.col;
                      if (to && to !== moving.to) setMoving({ ...moving, to });
                    }}
                    onPointerCancel={() => setMoving(null)}
                    onPointerUp={() => {
                      if (moving && moving.from !== moving.to)
                        controls.move(
                          moving.from,
                          sections.findIndex((x) => x.id === moving.to),
                        );
                      setMoving(null);
                    }}
                  >
                    ⠿
                  </span>
                )}
                <h2 className="flex min-w-0 flex-1 items-center gap-1.5 pl-1 text-sm font-semibold">
                  <button title="Rename column" onClick={() => controls.open("rename", id)} className="truncate py-2 hover:underline">
                    {colName(id)}
                  </button>
                  <span
                    title={`${openCount} open${doneCount ? `, ${doneCount} done` : ""}`}
                    className="flex items-baseline gap-1 font-mono text-xs font-normal text-muted"
                  >
                    {openCount}
                    {doneCount > 0 && <span className="text-[11px]">+{doneCount} done</span>}
                  </span>
                </h2>
                <button
                  aria-label={"Add task to " + colName(id)}
                  onClick={() => onAdd(id)}
                  className="grid size-9 place-items-center hover:bg-hair max-md:size-11"
                >
                  <Plus />
                </button>
                {controls.options(section)}
              </div>
              {left > 0 && <p className="px-3 pt-2 font-mono text-xs text-muted">{durationLabel(left)} left</p>}
              <ul className="flex min-h-[60px] flex-col gap-2 p-2">
                {!columnTasks.length && over < 0 && <li className="border border-dashed border-hair px-2 py-4 text-center text-sm text-muted">Drop a task here</li>}
                {columnTasks.map((t) => {
                  // The card being dragged keeps its place (it holds the pointer) but fades.
                  const mine = t.id === drag?.id;
                  const here = !mine && over === n++;
                  return (
                    <li key={t.id} className={mine ? "opacity-30" : ""}>
                      {here && <DropHere />}
                      <div className="relative">
                        <Card task={t} ctx={ctx} {...handlers(t.id)} />
                        <button
                          className="absolute right-px top-px grid size-9 place-items-center text-xs hover:bg-hair max-md:size-10"
                          aria-label={"Actions for " + t.data.title}
                          onClick={() => {
                            setConfirm(false);
                            setMenu(t.id);
                          }}
                        >
                          •••
                        </button>
                      </div>
                    </li>
                  );
                })}
                {over >= 0 && over === columnTasks.filter((t) => t.id !== drag?.id).length && <DropHere />}
              </ul>
              <button
                type="button"
                onClick={() => onAdd(id)}
                className="flex items-center gap-2 border-t border-hair px-3 py-2.5 text-left text-[13.5px] text-muted hover:text-ink"
              >
                <Plus /> Add a task
              </button>
            </section>
          );
        })}
      </div>
  );
}
