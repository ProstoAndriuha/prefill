import { useCanvasController } from "./useCanvasController";
import { CanvasView } from "./CanvasView";

export function Canvas(props: Parameters<typeof useCanvasController>[0]) {
  const controller = useCanvasController(props);
  return <CanvasView c={controller} />;
}
