import { useBoardController } from "./useBoardController";
import { BoardView } from "./BoardView";

export function Board(props: Parameters<typeof useBoardController>[0]) {
  const controller = useBoardController(props);
  if (!controller || !("__model" in controller)) return controller;
  return <BoardView c={controller} />;
}

export * from "./useBoardController";
