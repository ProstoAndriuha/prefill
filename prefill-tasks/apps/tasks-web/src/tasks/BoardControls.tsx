import type { BoardModel } from "./useBoardController";
export function BoardControls({ c }: { c: BoardModel }) {
  const {
    columns,
    drag,
    moving,
    nav,
    hint,
    dismissHint,
    scrollBy,
    colName,
  } = c;
  return (
<><div className="board-nav flex min-h-8 flex-wrap items-center gap-2 max-md:px-4">
        <p role="status" className="font-mono text-[12px] text-muted">
          {drag?.over ? `Moving to ${colName(drag.over.section)} · Esc to cancel` : moving ? `Move column to ${colName(moving.to)}` : ""}
        </p>
        {columns.length > 1 && <div className="ml-auto flex items-center gap-1.5">
          <span className="font-mono text-[11px] text-muted">
            {columns.length} {columns.length === 1 ? "column" : "columns"}
          </span>
          <button type="button" className="board-scroll-btn" aria-label="Scroll columns left" title="Previous columns" disabled={!nav.left} onClick={() => scrollBy(-1)}>
            ‹
          </button>
          <button type="button" className="board-scroll-btn" aria-label="Scroll columns right" title="More columns" disabled={!nav.right} onClick={() => scrollBy(1)}>
            ›
          </button>
        </div>}
      </div>
      {hint && (
        <div className="board-hint mx-10 max-lg:mx-6 max-md:mx-4">
          <span>Hold a card to drag it, or use ••• to move it.</span>
          <button type="button" onClick={dismissHint}>
            Got it
          </button>
        </div>
      )}</>
  );
}
