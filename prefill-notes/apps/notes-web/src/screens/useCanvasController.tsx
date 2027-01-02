import { useCanvasState } from "./useCanvasState";
import { useCanvasHistory } from "./useCanvasHistory";
import { useCanvasFiles } from "./useCanvasFiles";
import { useCanvasPointers } from "./useCanvasPointers";
import { useCanvasCommands } from "./useCanvasCommands";
import { useCanvasRendering } from "./useCanvasRendering";
import type { Props } from "./canvas-tools";

export function useCanvasController(props: Props) {
  const { files: stored, ...rest } = props;
  const input = { ...rest, stored };
  const state = useCanvasState({
    ...input,
  });
  const history = useCanvasHistory({
    ...input,
    ...state,
  });
  const files = useCanvasFiles({
    ...input,
    ...state,
    ...history,
  });
  const pointers = useCanvasPointers({
    ...input,
    ...state,
    ...history,
    ...files,
  });
  const commands = useCanvasCommands({
    ...input,
    ...state,
    ...history,
    ...files,
    ...pointers,
  });
  const rendering = useCanvasRendering({
    ...input,
    ...state,
    ...history,
    ...files,
    ...pointers,
    ...commands,
  });
  return {
    ...input,
    ...state,
    ...history,
    ...files,
    ...pointers,
    ...commands,
    ...rendering,
  };
}
