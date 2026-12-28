import type { Command } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { isInTable, selectedRect } from "@tiptap/pm/tables";

function deletePart(part: "row" | "column"): Command {
  return ({ state, tr, dispatch, commands }) => {
    if (!isInTable(state)) return false;
    // The native commands can remove multiple rows or columns and only check the last one on dispatch.
    const { map, left, right, top, bottom } = selectedRect(state);
    const allowed = part === "row" ? map.height > 1 && bottom - top === 1 : map.width > 1 && right - left === 1;
    if (!allowed || !dispatch) return allowed;

    // Undo must restore the deleted cells even if the table was just inserted.
    closeHistory(tr);
    return part === "row" ? commands.deleteRow() : commands.deleteColumn();
  };
}

export const deleteRow = deletePart("row");
export const deleteColumn = deletePart("column");
