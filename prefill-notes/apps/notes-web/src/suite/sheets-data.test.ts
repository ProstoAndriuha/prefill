import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initSync } from "@ironcalc/wasm-xlsx";
import { openWorkbook } from "./workbook.ts";
import {
  expandSelectionToEdge,
  fillDown,
  fillRight,
  parseCellReference,
  removeDuplicates,
  splitTextToColumns,
  transposeSelection,
  trimWhitespace,
} from "./sheets-data.ts";
import { matchSheetShortcut } from "./sheets-shortcuts.ts";

initSync({ module: readFileSync(new URL("wasm_bg.wasm", import.meta.resolve("@ironcalc/wasm-xlsx"))) });

test("fillDown and fillRight adjust relative formulas and copy values", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Sheet 1",
        cells: {
          A1: "10",
          A2: "20",
          A3: "30",
          B1: "=A1*2",
        },
      },
    ],
  });
  try {
    model.setSelectedCell(1, 2);
    model.setSelectedRange(1, 2, 3, 2);
    const down = fillDown(model);
    assert.equal(down, 2);
    assert.equal(model.getFormattedCellValue(0, 2, 2), "40");
    assert.equal(model.getFormattedCellValue(0, 3, 2), "60");

    model.setSelectedCell(1, 2);
    model.setSelectedRange(1, 2, 1, 4);
    const right = fillRight(model);
    assert.equal(right, 2);
    assert.equal(model.getFormattedCellValue(0, 1, 3), "40");
    assert.equal(model.getFormattedCellValue(0, 1, 4), "80");
  } finally {
    model.free();
  }
});

test("removeDuplicates, trimWhitespace, splitTextToColumns, and transposeSelection", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Data",
        cells: {
          A1: "Name",
          B1: "Role",
          A2: "  Alice   Smith ",
          B2: "Eng",
          A3: "Bob",
          B3: "Design",
          A4: "Bob",
          B4: "Design",
        },
      },
    ],
  });
  try {
    // Trim whitespace
    model.setSelectedRange(1, 1, 4, 2);
    const trimmed = trimWhitespace(model);
    assert.equal(trimmed, 1);
    assert.equal(model.getFormattedCellValue(0, 2, 1), "Alice Smith");

    // Remove duplicates
    model.setSelectedRange(1, 1, 4, 2);
    const dedup = removeDuplicates(model, true);
    assert.equal(dedup.removed, 1);
    assert.equal(dedup.remaining, 2);
    assert.equal(model.getFormattedCellValue(0, 4, 1), "");

    // Split text to columns
    model.setUserInput(0, 6, 1, "apple, banana, cherry");
    model.evaluate();
    model.setSelectedCell(6, 1);
    model.setSelectedRange(6, 1, 6, 1);
    const split = splitTextToColumns(model, ",");
    assert.equal(split.rowsSplit, 1);
    assert.equal(split.maxParts, 3);
    assert.equal(model.getFormattedCellValue(0, 6, 1), "apple");
    assert.equal(model.getFormattedCellValue(0, 6, 2), "banana");
    assert.equal(model.getFormattedCellValue(0, 6, 3), "cherry");

    // Transpose 1x3 -> 3x1
    model.setSelectedCell(6, 1);
    model.setSelectedRange(6, 1, 6, 3);
    assert.equal(transposeSelection(model), true);
    assert.equal(model.getFormattedCellValue(0, 6, 1), "apple");
    assert.equal(model.getFormattedCellValue(0, 7, 1), "banana");
    assert.equal(model.getFormattedCellValue(0, 8, 1), "cherry");
  } finally {
    model.free();
  }
});

test("expandSelectionToEdge selects contiguous block on Ctrl/Cmd+Shift+Arrow", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Sheet 1",
        cells: {
          A1: "1",
          A2: "2",
          A3: "3",
          B1: "4",
          C1: "5",
        },
      },
    ],
  });
  try {
    model.setSelectedCell(1, 1);
    model.setSelectedRange(1, 1, 1, 1);
    expandSelectionToEdge(model, "ArrowDown");
    assert.deepEqual(model.getSelectedView().range, [1, 1, 3, 1]);
    expandSelectionToEdge(model, "ArrowRight");
    assert.deepEqual(model.getSelectedView().range, [1, 1, 3, 3]);
  } finally {
    model.free();
  }
});

test("parseCellReference parses single cells, ranges, and sheet-qualified references", () => {
  assert.deepEqual(parseCellReference("b15", ["Sheet 1"]), {
    sheetIndex: undefined,
    top: 15,
    left: 2,
    bottom: 15,
    right: 2,
  });
  assert.deepEqual(parseCellReference("A1:D20", ["Sheet 1"]), {
    sheetIndex: undefined,
    top: 1,
    left: 1,
    bottom: 20,
    right: 4,
  });
  assert.deepEqual(parseCellReference("'Q1 Budget'!C3:E5", ["Summary", "Q1 Budget"]), {
    sheetIndex: 1,
    top: 3,
    left: 3,
    bottom: 5,
    right: 5,
  });
  assert.equal(parseCellReference("MissingSheet!A1", ["Sheet 1"]), null);
});

test("matchSheetShortcut maps Google Sheets and Google Docs shortcuts accurately", () => {
  const base = { metaKey: true, ctrlKey: false, shiftKey: false, altKey: false };
  assert.equal(matchSheetShortcut({ ...base, key: "b" }), "bold");
  assert.equal(matchSheetShortcut({ ...base, key: "k" }), "link");
  assert.equal(matchSheetShortcut({ ...base, key: "d" }), "fill-down");
  assert.equal(matchSheetShortcut({ ...base, key: "r" }), "fill-right");
  assert.equal(matchSheetShortcut({ ...base, key: "\\" }), "clear-formatting");
  assert.equal(matchSheetShortcut({ ...base, key: "/" }), "shortcuts");
  assert.equal(matchSheetShortcut({ ...base, key: "g" }), "goto");
  assert.equal(matchSheetShortcut({ ...base, shiftKey: true, key: "T" }), "table");
  assert.equal(matchSheetShortcut({ ...base, shiftKey: true, key: "E" }), "align-center");
  assert.equal(matchSheetShortcut({ ...base, shiftKey: true, key: "X" }), "strikethrough");
  assert.equal(matchSheetShortcut({ ...base, shiftKey: true, key: "$", code: "Digit4" }), "fmt-currency");
  assert.equal(matchSheetShortcut({ ...base, shiftKey: true, key: "%", code: "Digit5" }), "fmt-percent");
  assert.equal(matchSheetShortcut({ ...base, shiftKey: true, key: "ArrowDown" }), "select-edge-down");
  assert.equal(matchSheetShortcut({ metaKey: false, ctrlKey: false, shiftKey: true, altKey: true, key: "5", code: "Digit5" }), "strikethrough");
  assert.equal(matchSheetShortcut({ metaKey: false, ctrlKey: false, shiftKey: true, altKey: false, key: "Enter" }), "move-up");
  assert.equal(matchSheetShortcut({ ...base, altKey: true, key: "=", code: "Equal" }), "insert-row");
  assert.equal(matchSheetShortcut({ ...base, altKey: true, key: "-", code: "Minus" }), "delete-row");
  assert.equal(matchSheetShortcut({ ...base, altKey: true, key: "9", code: "Digit9" }), "hide-row");
  assert.equal(matchSheetShortcut({ ...base, altKey: true, key: "0", code: "Digit0" }), "hide-col");
  assert.equal(matchSheetShortcut({ ...base, altKey: true, shiftKey: true, key: "(", code: "Digit9" }), "unhide-row");
  assert.equal(matchSheetShortcut({ ...base, altKey: true, shiftKey: true, key: ")", code: "Digit0" }), "unhide-col");
});
