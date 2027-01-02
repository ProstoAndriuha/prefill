import { useSheetContextMenu } from "./useSheetContextMenu";
import { SheetContextClipboard } from "./SheetContextClipboard";
import { SheetContextStructure } from "./SheetContextStructure";
import { SheetContextActions } from "./SheetContextActions";
import type { SheetEditorContext } from "./sheet-context";

export function SheetContextMenu({ ctx }: { ctx: SheetEditorContext }) {
  const m = useSheetContextMenu(ctx);
  if (!m) return null;
  return (
    <div
      ref={m.menuRef}
      className={`sheet-ctx-menu${m.pos.flipSub ? " sheet-ctx-flip" : ""}`}
      style={{ left: m.pos.left, top: m.pos.top }}
      role="menu"
      aria-label="Cell context menu"
    >
      <SheetContextClipboard m={m} />
      <SheetContextStructure m={m} />
      <SheetContextActions m={m} />
    </div>
  );
}
