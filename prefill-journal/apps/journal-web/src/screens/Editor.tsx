import { useEditorController } from "./useEditorController";
import { EditorView } from "./EditorView";
export { ribbonDay } from "./useEditorController";

export function Editor(props: Parameters<typeof useEditorController>[0]) {
  const controller = useEditorController(props);
  if (!controller || !("__model" in controller)) return controller;
  return <EditorView c={controller} />;
}

export * from "./useEditorController";
