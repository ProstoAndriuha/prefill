import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initSync } from "@ironcalc/wasm-xlsx";
import { openWorkbook } from "./workbook.ts";
import {
  applyAlternatingColors,
  autoFitColumns,
  createBlankTable,
  formatRangeAsTable,
  removeTableFormatting,
  resolveTableTarget,
} from "./sheets-tables.ts";

initSync({ module: readFileSync(new URL("wasm_bg.wasm", import.meta.resolve("@ironcalc/wasm-xlsx"))) });

test("createBlankTable creates headers, banded rows, and optional total row", () => {
  const model = openWorkbook({ tabs: [{ name: "Sheet 1", cells: {} }] });
  try {
    model.setSelectedCell(2, 2); // B2
    const bounds = createBlankTable(model, {
      rows: 4,
      cols: 3,
      themeId: "blue",
      hasHeader: true,
      bandedRows: true,
      totalRow: true,
      autoFit: true,
    });
    assert.deepEqual(bounds, { top: 2, left: 2, bottom: 6, right: 4 });
    assert.equal(model.getFormattedCellValue(0, 2, 2), "Column 1");
    assert.equal(model.getFormattedCellValue(0, 2, 4), "Column 3");
    assert.equal(model.getFormattedCellValue(0, 6, 2), "Total");

    const headerStyle = model.getCellStyle(0, 2, 2).style;
    assert.equal(headerStyle.font.b, true);
    assert.equal(model.resolveColor(headerStyle.fill.color).toLowerCase(), "#1a73e8");

    const row1Style = model.getCellStyle(0, 3, 2).style;
    const row2Style = model.getCellStyle(0, 4, 2).style;
    assert.notEqual(
      model.resolveColor(row1Style.fill.color).toLowerCase(),
      model.resolveColor(row2Style.fill.color).toLowerCase(),
    );
  } finally {
    model.free();
  }
});

test("formatRangeAsTable converts populated data with automatic SUM total row and auto-fit", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Budget",
        cells: {
          A1: "Category",
          B1: "Q1",
          C1: "Q2",
          A2: "Rent",
          B2: "1200",
          C2: "1200",
          A3: "Groceries",
          B3: "450",
          C3: "500",
        },
      },
    ],
  });
  try {
    model.setSelectedCell(2, 2);
    const target = resolveTableTarget(model);
    assert.equal(target.hasData, true);
    assert.deepEqual({ top: target.top, left: target.left, bottom: target.bottom, right: target.right }, {
      top: 1,
      left: 1,
      bottom: 3,
      right: 3,
    });

    const out = formatRangeAsTable(model, target.sheet, target.top, target.left, target.bottom, target.right, {
      themeId: "green",
      hasHeader: true,
      bandedRows: true,
      totalRow: true,
      autoFit: true,
    });
    assert.equal(out.bottom, 4);
    assert.equal(model.getFormattedCellValue(0, 4, 1), "Total");
    assert.equal(model.getFormattedCellValue(0, 4, 2), "1650");
    assert.equal(model.getFormattedCellValue(0, 4, 3), "1700");

    // Removing table formatting keeps values intact
    removeTableFormatting(model, 0, out.top, out.left, out.bottom, out.right);
    assert.equal(model.getFormattedCellValue(0, 4, 2), "1650");
  } finally {
    model.free();
  }
});

test("applyAlternatingColors and autoFitColumns work on arbitrary ranges", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Sheet 1",
        cells: {
          A1: "A Very Long Column Header Name",
          A2: "Short",
          A3: "Medium text",
        },
      },
    ],
  });
  try {
    applyAlternatingColors(model, 0, 1, 1, 3, 1, "amber", true);
    assert.equal(model.getCellStyle(0, 1, 1).style.font.b, true);
    const fitted = autoFitColumns(model, 0, 1, 1);
    assert.equal(fitted, 1);
    assert.ok(model.getColumnWidth(0, 1) > 150);
  } finally {
    model.free();
  }
});
