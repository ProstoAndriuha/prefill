import assert from "node:assert/strict";
import test from "node:test";
import { openWorkbook, sortRangeInPlace } from "./workbook.ts";

test("sortRangeInPlace preserves cell styles, header styling, and active selection", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Styled",
        cells: {
          A1: "Item",
          B1: "Amount",
          A2: "Beta",
          B2: "100",
          A3: "Alpha",
          B3: "5",
          A4: "Gamma",
          B4: "30",
        },
      },
    ],
  });
  try {
    const styleRow = (row: number, entries: [string, string][]) => {
      for (const [path, value] of entries) {
        model.updateRangeStyle({ sheet: 0, row, column: 1, width: 2, height: 1 }, path, value);
      }
    };

    styleRow(1, [
      ["font.b", "true"],
      ["fill.color", "#eeeeee"],
    ]);
    styleRow(2, [
      ["font.b", "true"],
      ["fill.color", "#ff0000"],
      ["alignment.horizontal", "right"],
      ["num_fmt", "$#,##0.00"],
    ]);
    styleRow(3, [
      ["font.i", "true"],
      ["fill.color", "#00ff00"],
      ["alignment.horizontal", "center"],
      ["num_fmt", "0.0%"],
    ]);
    styleRow(4, [
      ["fill.color", "#0000ff"],
      ["num_fmt", "yyyy-mm-dd"],
    ]);

    // Set a distinct active selection before sorting.
    model.setSelectedCell(2, 2);
    model.setSelectedRange(1, 1, 4, 2);

    assert.equal(sortRangeInPlace(model, 0, 1, 1, 4, 2, 1, false, true), true);

    const fillHex = (style: ReturnType<typeof model.getCellStyle>["style"]) => {
      const f = style.fill as { color?: string; fg_color?: string; bg_color?: string };
      return (f.color ?? f.fg_color ?? f.bg_color)?.toLowerCase();
    };

    // Header row style untouched.
    const outHeader = model.getCellStyle(0, 1, 1).style;
    assert.equal(outHeader.font.b, true);
    assert.equal(fillHex(outHeader), "#eeeeee");

    // Sorted descending by Item: row 2 = Gamma, row 3 = Beta, row 4 = Alpha (every row moved).
    assert.deepEqual([2, 3, 4].map((r) => model.getFormattedCellValue(0, r, 1)), ["Gamma", "Beta", "Alpha"]);

    const outGamma = model.getCellStyle(0, 2, 2).style;
    assert.equal(fillHex(outGamma), "#0000ff");
    assert.equal(outGamma.num_fmt, "yyyy-mm-dd");

    const outBeta = model.getCellStyle(0, 3, 2).style;
    assert.equal(outBeta.font.b, true);
    assert.equal(fillHex(outBeta), "#ff0000");
    assert.equal(outBeta.alignment?.horizontal, "right");
    assert.equal(outBeta.num_fmt, "$#,##0.00");

    const outAlpha = model.getCellStyle(0, 4, 2).style;
    assert.equal(outAlpha.font.i, true);
    assert.equal(fillHex(outAlpha), "#00ff00");
    assert.equal(outAlpha.alignment?.horizontal, "center");
    assert.equal(outAlpha.num_fmt, "0.0%");

    // Active selection preserved.
    const afterView = model.getSelectedView();
    assert.equal(afterView.sheet, 0);
    assert.equal(afterView.row, 2);
    assert.equal(afterView.column, 2);
    assert.deepEqual(Array.from(afterView.range), [1, 1, 4, 2]);
  } finally {
    model.free();
  }
});

test("sorting an offset range keeps neighboring styles and restores another active sheet", () => {
  const model = openWorkbook({ tabs: [
    { name: "Data", cells: { B2: "Z", B3: "A", C3: "7" } },
    { name: "Other", cells: { A1: "Other" } },
  ] });
  try {
    for (const column of [1, 3]) {
      model.updateRangeStyle({ sheet: 0, row: 2, column, width: 1, height: 1 }, "font.b", "true");
    }
    model.setSelectedSheet(1);
    model.setSelectedCell(5, 4);
    const before = model.getSelectedView();
    assert.equal(sortRangeInPlace(model, 0, 2, 2, 3, 3, 2, true, false), true);
    assert.deepEqual(model.getSelectedView(), before);
    assert.equal(model.getCellStyle(0, 2, 1).style.font.b, true);
    assert.ok(!model.getCellStyle(0, 2, 3).style.font.b);
    assert.equal(model.getCellStyle(0, 3, 3).style.font.b, true);
  } finally {
    model.free();
  }
});
