import { Library } from "./Library";

import { leaves } from "../notes/workspace";

import type { useShellController } from "./useShellController";

export function ShellLibrary({ c }: { c: ReturnType<typeof useShellController> }) {
  const {
    notes,
    ws,
    setSidebar,
    library,
    setLibrary,
    setUndo,
    recent,
    importDest,
    setPaletteNew,
    importInput,
    phone,
    showList,
    open,
  } = c;
  return (
    <>{library && (
        <Library
          key={typeof library === "string" ? library : library.kind}
          view={library}
          show={setLibrary}
          notes={notes}
          open={open}
          recent={recent}
          tabs={[...new Set(leaves(ws.root).flatMap((l) => l.tabs))]}
          close={() => setLibrary(null)}
          folder={() => {
            if (phone) showList();
            setSidebar((s) => ({ ...s, open: true }));
            setPaletteNew((n) => n + 1);
          }}
          importFiles={(dest) => {
            importDest.current = dest;
            importInput.current?.click();
          }}
          trashed={setUndo}
        />
      )}</>
  );
}
