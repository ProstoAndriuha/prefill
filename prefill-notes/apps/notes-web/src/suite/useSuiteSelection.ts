import type { DragEvent } from "react";
import { moveWouldCycle } from "./move";
import { confirmRecursiveTrash, planRecursiveRestore, planRecursiveTrash } from "./trash";
import { selectedFileBytes } from "./bulk-selection";

import { bytes, download, isFile } from "./storage";

import { motionElement } from "./product-motion";
import type { useSuiteState } from "./useSuiteState";
import type { useSuitePersistence } from "./useSuitePersistence";
import type { useSuiteFileActions } from "./useSuiteFileActions";
import type { useSuiteLibrary } from "./useSuiteLibrary";
type Options = Pick<ReturnType<typeof useSuiteState>, "currentAppId" | "app" | "items" | "view" | "sizeMB" | "setSizeMB" | "checked" | "setChecked" | "setBulkMove" | "say" | "fail" | "itemsRef" | "setDragOverlay" | "dragDepthRef" | "draggingIdsRef" | "draggingIds" | "setDraggingIds" | "dropTargetId" | "setDropTargetId" | "askConfirm" | "input" | "selectionAnchor">
  & Pick<ReturnType<typeof useSuitePersistence>, "act" | "flush" | "saveMany">
  & Pick<
  ReturnType<typeof useSuiteFileActions>,
    "usedIn"
>
  & Pick<
  ReturnType<typeof useSuiteLibrary>,
    "visible"
>;

export function useSuiteSelection({ currentAppId, app, items, view, sizeMB, setSizeMB, checked, setChecked, setBulkMove, say, fail, itemsRef, setDragOverlay, dragDepthRef, draggingIdsRef, draggingIds, setDraggingIds, dropTargetId, setDropTargetId, askConfirm, input, selectionAnchor, act, flush, saveMany, usedIn, visible }: Options) {
  const selectRow = (id: string, e: React.MouseEvent) => {
    if (e.shiftKey && selectionAnchor.current) {
      const a = visible.findIndex((i) => i.id === selectionAnchor.current);
      const b = visible.findIndex((i) => i.id === id);
      if (a >= 0 && b >= 0) {
        setChecked(new Set(visible.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => i.id)));
        return;
      }
    }
    selectionAnchor.current = id;
    if (e.metaKey || e.ctrlKey) checkOne(id);
    else setChecked(new Set([id]));
  };
  const account = (fn: () => void) =>
    act(async () => {
      await flush();
      fn();
    });
  const trigger = () => input.current?.click();

  // ── bulk actions
  function changeSize(value: string) {
    if (sizeMB === value) return;
    setSizeMB(value);
    // Bulk actions must not include files hidden by a new size limit.
    setChecked(new Set());
    selectionAnchor.current = "";
  }
  const checkOne = (id: string) =>
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const checkedItems = items.filter((i) => checked.has(i.id) && !i.data.driveTrash);
  const checkedTrash = items.filter((i) => checked.has(i.id) && !!i.data.driveTrash);
  const checkedFiles = checkedItems.filter(isFile);
  const fileBytes = currentAppId === "drive" ? selectedFileBytes(checkedFiles.map((i) => i.data.size)) : null;
  const allStarred = checkedItems.length > 0 && checkedItems.every((i) => i.data.star);
  const moveNodes = items.map((i) => ({ id: i.id, parent: i.data.parent ?? "" }));
  const checkedIds = new Set(checkedItems.map((i) => i.id));
  const allVisibleChecked = visible.length > 0 && visible.every((i) => checked.has(i.id));
  const toggleAll = () => setChecked(allVisibleChecked ? new Set() : new Set(visible.map((i) => i.id)));
  async function bulkTrash() {
    if (!checkedItems.length) return;
    const plan = planRecursiveTrash(items, checkedItems);
    if (!plan.items.length) return;
    await confirmRecursiveTrash(
      plan.items,
      plan.folderCount,
      plan.descendantCount,
      (i) => ({ name: i.data.name, references: usedIn(i) }),
      (msg) => askConfirm(msg, "Move to Trash"),
      async (targets) => {
        const stamp = Date.now();
        setChecked((prev) => {
          const remaining = new Set(prev);
          for (const i of targets) remaining.delete(i.id);
          return remaining;
        });
        say(targets.length === 1 ? "Moved 1 item to Trash" : `Moved ${targets.length} items to Trash`);
        await saveMany(targets.map((i) => ({ ...i, data: { ...i.data, driveTrash: stamp } })));
      },
    );
  }
  async function bulkRestore() {
    if (!checkedTrash.length) return;
    const toRestore = planRecursiveRestore(items, checkedTrash);
    setChecked(new Set());
    await saveMany(toRestore.map((i) => ({ ...i, data: { ...i.data, driveTrash: undefined } })));
    say(toRestore.length === 1 ? "Restored 1 item" : `Restored ${toRestore.length} items`);
  }
  async function bulkStar() {
    const star = !allStarred;
    const toUpdate = checkedItems.filter((i) => i.data.star !== star).map((i) => ({ ...i, data: { ...i.data, star } }));
    setChecked(new Set());
    await saveMany(toUpdate);
  }
  async function bulkDownload() {
    for (const i of checkedFiles) await download(i.data.name, new Blob([(await bytes(i)) as BlobPart]));
  }
  async function moveItemsTo(ids: string[], target: string) {
    const idSet = new Set(ids);
    const toMove = itemsRef.current.filter((i) => idSet.has(i.id) && !i.data.driveTrash);
    if (!toMove.length) return;
    const nodes = itemsRef.current.map((i) => ({ id: i.id, parent: i.data.parent ?? "" }));
    if (moveWouldCycle(nodes, new Set(toMove.map((i) => i.id)), target)) {
      fail("That folder is inside the selection. Choose another place.");
      return;
    }
    const actuallyMoving = toMove.filter((i) => (i.data.parent ?? "") !== target);
    if (!actuallyMoving.length) return;
    setChecked(new Set());
    setBulkMove(false);
    const destName = target ? (itemsRef.current.find((f) => f.id === target)?.data.name ?? "folder") : "My files";
    say(actuallyMoving.length === 1 ? `Moved “${actuallyMoving[0].data.name}” to ${destName}` : `Moved ${actuallyMoving.length} items to ${destName}`);
    await saveMany(actuallyMoving.map((i) => ({ ...i, data: { ...i.data, parent: target } })));
  }
  async function bulkMoveTo(target: string) {
    await moveItemsTo(checkedItems.map((i) => i.id), target);
  }
  const canDropItemsInto = (targetId: string) => {
    const ids = draggingIdsRef.current;
    if (!ids.length) return false;
    const idSet = new Set(ids);
    if (moveWouldCycle(moveNodes, idSet, targetId)) return false;
    return itemsRef.current.some((i) => idSet.has(i.id) && !i.data.driveTrash && (i.data.parent ?? "") !== targetId);
  };
  const startItemDrag = (e: DragEvent, itemId: string) => {
    if (app !== "drive" || view === "Trash") return;
    const ids = checked.has(itemId) && checkedItems.some((i) => i.id === itemId) ? checkedItems.map((i) => i.id) : [itemId];
    draggingIdsRef.current = ids;
    setDraggingIds(ids);
    e.dataTransfer.setData("application/x-prefill-items", JSON.stringify(ids));
    e.dataTransfer.effectAllowed = "move";
    e.stopPropagation();
  };
  const endItemDrag = () => {
    draggingIdsRef.current = [];
    setDraggingIds([]);
    setDropTargetId(null);
    dragDepthRef.current = 0;
    setDragOverlay(false);
  };
  const folderDropProps = (targetId: string) => ({
    "data-drop-target": dropTargetId === targetId && draggingIds.length > 0 ? "true" : undefined,
    onDragOver: (e: DragEvent) => {
      if (!draggingIdsRef.current.length || !canDropItemsInto(targetId)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      if (dropTargetId !== targetId) setDropTargetId(targetId);
    },
    onDragEnter: (e: DragEvent) => {
      if (!draggingIdsRef.current.length || !canDropItemsInto(targetId)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropTargetId(targetId);
    },
    onDragLeave: (e: DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      if (dropTargetId === targetId) setDropTargetId(null);
    },
    onDrop: (e: DragEvent) => {
      const raw = e.dataTransfer.getData("application/x-prefill-items");
      if (!raw && !draggingIdsRef.current.length) return;
      e.preventDefault();
      e.stopPropagation();
      let ids = draggingIdsRef.current;
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === "string");
        } catch {
          /* ignore */
        }
      }
      endItemDrag();
      if (ids.length) {
        const nodes = itemsRef.current.map((i) => ({ id: i.id, parent: i.data.parent ?? "" }));
        if (!moveWouldCycle(nodes, new Set(ids), targetId)) {
          motionElement(e.currentTarget.querySelector(".drive-folder, .folder-ico") ?? e.currentTarget, "drop");
          act(() => moveItemsTo(ids, targetId));
        }
      }
    },
  });
  return { selectRow, account, trigger, changeSize, checkOne, checkedItems, checkedTrash, checkedFiles, fileBytes, allStarred, moveNodes, checkedIds, allVisibleChecked, toggleAll, bulkTrash, bulkRestore, bulkStar, bulkDownload, bulkMoveTo, startItemDrag, endItemDrag, folderDropProps };
}
