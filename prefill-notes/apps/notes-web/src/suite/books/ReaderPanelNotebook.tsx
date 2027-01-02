import type { useReaderController } from "./useReaderController";

import { Notebook } from "./Notebook";

export function ReaderPanelNotebook({ c }: { c: ReturnType<typeof useReaderController> }) {
  const {
    item,
    lib,
    panel,
    marks,
    editor,
    go,
  } = c;
  return (
    <>{panel === "Notebook" && (
                  <Notebook
                    lib={lib}
                    items={[item]}
                    jump={(_, id) => go(marks.find((m) => m.id === id)!.page, 0, true, id)}
                    edit={editor}
                  />
                )}</>
  );
}
