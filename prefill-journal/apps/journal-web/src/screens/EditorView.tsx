import { EditorHeading } from "./EditorHeading";
import { EditorToolbar } from "./EditorToolbar";
import { EditorPanels } from "./EditorPanels";
import { EditorCanvas } from "./EditorCanvas";
import type { EditorModel } from "./useEditorController";

export function EditorView({ c }: { c: EditorModel }) {
  const {

  } = c;
  return (
<div className="flex min-h-0 flex-1 flex-col">
      <EditorHeading c={c} />

      <EditorToolbar c={c} />
      <EditorPanels c={c} />
      <EditorCanvas c={c} />
    </div>
  );
}
