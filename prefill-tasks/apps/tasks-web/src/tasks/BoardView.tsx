import { BoardControls } from "./BoardControls";
import { BoardColumns } from "./BoardColumns";
import { BoardSelection } from "./BoardSelection";
import type { BoardModel } from "./useBoardController";

export function BoardView({ c }: { c: BoardModel }) {
  const {

  } = c;
  return (
<div className="kanban flex min-h-0 flex-col gap-3">
      <BoardControls c={c} />
      <BoardColumns c={c} />
      <BoardSelection c={c} />
    </div>
  );
}
