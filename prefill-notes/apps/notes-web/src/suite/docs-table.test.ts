import assert from "node:assert/strict";
import { test } from "node:test";
import { Editor } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import { history } from "@tiptap/pm/history";
import { selectedRect } from "@tiptap/pm/tables";
import StarterKit from "@tiptap/starter-kit";
import { deleteColumn, deleteRow } from "./docs-table.ts";

function setup() {
  const editor = new Editor({
    element: null,
    extensions: [StarterKit, TableKit],
    content: { type: "doc", content: [{ type: "paragraph" }] },
  });
  editor.view.updateState(editor.state.reconfigure({ plugins: [history()] }));
  return editor;
}

test("row and column deletion stop at the last row or column", () => {
  const editor = setup();
  assert.equal(editor.can().command(deleteRow), false);
  assert.equal(editor.can().command(deleteColumn), false);
  editor.commands.insertTable({ rows: 2, cols: 2 });
  assert.equal(editor.commands.command(deleteRow), true);
  assert.equal(editor.can().command(deleteRow), false);
  assert.equal(editor.can().command(deleteColumn), true);
  assert.equal(editor.commands.command(deleteColumn), true);
  const lastCell = editor.getJSON();
  assert.equal(editor.can().command(deleteColumn), false);
  assert.equal(editor.commands.command(deleteRow), false);
  assert.equal(editor.commands.command(deleteColumn), false);
  assert.deepEqual(editor.getJSON(), lastCell);
});

test("deleting a row or column is a separate undo step from inserting the table", () => {
  for (const command of [deleteRow, deleteColumn]) {
    const editor = setup();
    editor.commands.insertTable({ rows: 3, cols: 3 });
    const before = editor.getJSON();
    assert.equal(editor.commands.command(command), true);
    assert.notDeepEqual(editor.getJSON(), before);
    assert.equal(editor.commands.undo(), true);
    assert.deepEqual(editor.getJSON(), before);
  }
});

test("a multi-cell selection never removes more than one row or column", () => {
  const editor = setup();
  editor.commands.insertTable({ rows: 3, cols: 3 });
  const { map, tableStart } = selectedRect(editor.state);
  editor.commands.setCellSelection({ anchorCell: tableStart + map.map[0], headCell: tableStart + map.map[1] });
  assert.equal(editor.can().command(deleteRow), true);
  assert.equal(editor.can().command(deleteColumn), false);
  editor.commands.setCellSelection({ anchorCell: tableStart + map.map[0], headCell: tableStart + map.map[3] });
  assert.equal(editor.can().command(deleteRow), false);
  assert.equal(editor.can().command(deleteColumn), true);
});

test("the surviving cell keeps its text and formatting after the first row and column are removed", () => {
  const editor = setup();
  editor.commands.insertTable({ rows: 2, cols: 2 });
  const { map, tableStart } = selectedRect(editor.state);
  const paragraphStart = (i: number) => tableStart + map.map[i] + 2;
  editor.commands.insertContentAt(paragraphStart(3), { type: "text", text: "Keep", marks: [{ type: "bold" }] });
  const cell = editor.state.doc.child(0).child(1).child(1);
  editor.commands.setTextSelection(paragraphStart(0));
  assert.equal(editor.commands.command(deleteRow), true);
  assert.equal(editor.commands.command(deleteColumn), true);
  assert.ok(editor.state.doc.child(0).child(0).child(0).eq(cell));
});
