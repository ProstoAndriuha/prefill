import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { initSync } from "@ironcalc/wasm-xlsx";
import {
  activeFormulaFunction,
  DEFAULT_FIND_OPTIONS,
  findInWorkbook,
  replaceAllMatches,
  replaceCellText,
  replaceMatch,
  stepNumberFormatDecimals,
} from "./sheets-find.ts";
import { isDateTimeFormat, numOf, selectionFromRange } from "./viz.ts";
import { contrastTextColor } from "./selection-png.ts";
import { addView, dataRegionBounds, openWorkbook, populatedCells, sheetValues, sortRangeInPlace } from "./workbook.ts";

initSync({ module: readFileSync(new URL("wasm_bg.wasm", import.meta.resolve("@ironcalc/wasm-xlsx"))) });

test("find and replace respects scope, matchCase, matchEntireCell, and searchFormulas", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Budget",
        cells: {
          A1: "Alpha",
          A2: "alpha beta",
          A3: "ALPHA",
          B1: "100",
          B2: "=B1*2",
          B3: "200",
        },
      },
      {
        name: "Archive",
        cells: { A1: "Alpha", A2: "Gamma" },
      },
    ],
  });
  try {
    // Active sheet, case-insensitive substring
    const sheetHits = findInWorkbook(model, "alpha", DEFAULT_FIND_OPTIONS);
    assert.deepEqual(
      sheetHits.map((m) => `${m.sheetName}!${m.address}`),
      ["Budget!A1", "Budget!A2", "Budget!A3"],
    );

    // All sheets
    const allHits = findInWorkbook(model, "alpha", { ...DEFAULT_FIND_OPTIONS, scope: "all" });
    assert.equal(allHits.length, 4);

    // Match case
    const caseHits = findInWorkbook(model, "Alpha", { ...DEFAULT_FIND_OPTIONS, scope: "all", matchCase: true });
    assert.deepEqual(
      caseHits.map((m) => `${m.sheetName}!${m.address}`),
      ["Budget!A1", "Archive!A1"],
    );

    // Match entire cell
    const entireHits = findInWorkbook(model, "alpha", { ...DEFAULT_FIND_OPTIONS, matchEntireCell: true });
    assert.deepEqual(
      entireHits.map((m) => m.address),
      ["A1", "A3"],
    );

    // Search formulas vs formatted values
    assert.equal(findInWorkbook(model, "B1*2", DEFAULT_FIND_OPTIONS).length, 0);
    const formulaHits = findInWorkbook(model, "B1*2", { ...DEFAULT_FIND_OPTIONS, searchFormulas: true });
    assert.deepEqual(
      formulaHits.map((m) => `${m.address}:${m.isFormula}`),
      ["B2:true"],
    );

    // Replace single match
    const replacedOne = replaceMatch(model, sheetHits[1], "alpha", "omega", DEFAULT_FIND_OPTIONS);
    assert.equal(replacedOne, true);
    assert.equal(model.getFormattedCellValue(0, 2, 1), "omega beta");
    assert.equal(model.getFormattedCellValue(0, 1, 1), "Alpha");

    // Replace all on active sheet
    const remaining = findInWorkbook(model, "alpha", DEFAULT_FIND_OPTIONS);
    const count = replaceAllMatches(model, remaining, "alpha", "Zeta", DEFAULT_FIND_OPTIONS);
    assert.equal(count, 2);
    assert.equal(model.getFormattedCellValue(0, 1, 1), "Zeta");
    assert.equal(model.getFormattedCellValue(0, 3, 1), "Zeta");
    assert.equal(model.getFormattedCellValue(1, 1, 1), "Alpha"); // untouched on other sheet
    assert.equal(model.canUndo(), true);
  } finally {
    model.free();
  }
});

test("replaceCellText handles regex metacharacters literally", () => {
  assert.equal(
    replaceCellText("cost is $10.00 (est.)", "$10.00", "$20.00", { matchCase: false, matchEntireCell: false }),
    "cost is $20.00 (est.)",
  );
  assert.equal(
    replaceCellText("A+B", "a+b", "C", { matchCase: false, matchEntireCell: true }),
    "C",
  );
  assert.equal(
    replaceCellText("A+B", "a+b", "C", { matchCase: true, matchEntireCell: true }),
    "A+B",
  );
});

test("numOf and isDateTimeFormat parse accounting negatives and reject dates", () => {
  // Accounting negatives must NOT become positive numbers
  assert.equal(numOf("(1,200.50)"), -1200.5);
  assert.equal(numOf("($1,200.50)"), -1200.5);
  assert.equal(numOf("−45.25"), -45.25);
  assert.equal(numOf("-$99.99"), -99.99);
  assert.equal(numOf("(15%)"), -0.15);

  // Regular formatted numbers
  assert.equal(numOf("1,234.56"), 1234.56);
  assert.equal(numOf("€500.00"), 500);
  assert.equal(numOf("₹1,000"), 1000);
  assert.equal(numOf("25%"), 0.25);
  assert.equal(numOf("1.25E+03"), 1250);
  assert.equal(numOf("0"), 0);

  // Dates and times must NEVER become integers like 12302026
  assert.equal(numOf("12/30/2026"), null);
  assert.equal(numOf("2026-12-30"), null);
  assert.equal(numOf("14:30:00"), null);
  assert.equal(numOf("12/30/2026", "12/30/2026", "mm/dd/yyyy"), null);
  assert.equal(numOf("46386", "46386", "yyyy-mm-dd"), null);
  assert.equal(isDateTimeFormat("yyyy-mm-dd"), true);
  assert.equal(isDateTimeFormat("hh:mm:ss"), true);
  assert.equal(isDateTimeFormat("mm/dd/yyyy"), true);
  assert.equal(isDateTimeFormat("#,##0.00"), false);
  assert.equal(isDateTimeFormat('"$"#,##0.00'), false);
  assert.equal(isDateTimeFormat("general"), false);

  // Errors & non-numeric strings
  assert.equal(numOf("#DIV/0!"), null);
  assert.equal(numOf("#VALUE!"), null);
  assert.equal(numOf("TRUE"), null);
  assert.equal(numOf("Room 101"), null);

  // Integration with IronCalc selectionFromRange
  const model = openWorkbook({
    tabs: [{ name: "Ledger", cells: { A1: "-1200.5", A2: "12/30/2026", A3: "=SUM(A1,200.5)" } }],
  });
  try {
    model.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 1, height: 1 }, "num_fmt", '$#,##0.00;($#,##0.00);"-"');
    model.updateRangeStyle({ sheet: 0, row: 3, column: 1, width: 1, height: 1 }, "num_fmt", '$#,##0.00;($#,##0.00);"-"');
    const sel = selectionFromRange(model, 0, 1, 1, 3, 1);
    assert.ok(sel);
    assert.deepEqual(
      sel.cells.map((c) => c.value),
      [-1200.5, null, -1000],
    );
  } finally {
    model.free();
  }
});

test("activeFormulaFunction handles nested parentheses and quoted strings", () => {
  assert.equal(activeFormulaFunction('=IF(SUM(A1:A5)>10,"y","n")'), "IF");
  assert.equal(activeFormulaFunction('=IF(SUM(A1:A5)>10,"y","n"'), "IF");
  assert.equal(activeFormulaFunction("=IF(SUM(A1:A5"), "SUM");
  assert.equal(activeFormulaFunction('=IF(A1="SUM(","ok","no"'), "IF");
  assert.equal(activeFormulaFunction("="), null);
  assert.equal(activeFormulaFunction("SUM(A1:A5)"), null);
});

test("stepNumberFormatDecimals increments and decrements cleanly", () => {
  assert.equal(stepNumberFormatDecimals("general", 1), "0.0");
  assert.equal(stepNumberFormatDecimals("general", -1), "0");
  assert.equal(stepNumberFormatDecimals('"$"#,##0.00', 1), '"$"#,##0.000');
  assert.equal(stepNumberFormatDecimals('"$"#,##0.00', -1), '"$"#,##0.0');
  assert.equal(stepNumberFormatDecimals('"$"#,##0', -1), '"$"#,##0');
  assert.equal(stepNumberFormatDecimals("0.00%", -1), "0.0%");
  assert.equal(stepNumberFormatDecimals("0%", 1), "0.0%");
});

test("contrastTextColor picks light text on dark fills and dark text on light fills", () => {
  assert.equal(contrastTextColor("#000000"), "#ffffff");
  assert.equal(contrastTextColor("#1c4587"), "#ffffff");
  assert.equal(contrastTextColor("#0c343d"), "#ffffff");
  assert.equal(contrastTextColor("#fff"), "#202124");
  assert.equal(contrastTextColor("#fff2cc"), "#202124");
  assert.equal(contrastTextColor("#d9ead3"), "#202124");
});

test("sortRangeInPlace sorts numeric and text columns while preserving header and blanks", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Items",
        cells: {
          A1: "Item", B1: "Cost",
          A2: "Gamma", B2: "30",
          A3: "Alpha", B3: "5",
          A4: "Beta", B4: "100",
          A5: "", B5: "",
        },
      },
    ],
  });
  try {
    assert.equal(sortRangeInPlace(model, 0, 1, 1, 5, 2, 2, true, true), true);
    assert.equal(model.getFormattedCellValue(0, 1, 1), "Item");
    assert.deepEqual([2, 3, 4, 5].map((r) => model.getFormattedCellValue(0, r, 1)), ["Alpha", "Gamma", "Beta", ""]);
    assert.deepEqual([2, 3, 4, 5].map((r) => model.getFormattedCellValue(0, r, 2)), ["5", "30", "100", ""]);

    assert.equal(sortRangeInPlace(model, 0, 1, 1, 4, 2, 2, false, true), true);
    assert.deepEqual([2, 3, 4].map((r) => model.getFormattedCellValue(0, r, 1)), ["Beta", "Gamma", "Alpha"]);
  } finally {
    model.free();
  }
});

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

test("addView keeps header row pinned and gives the created sheet a clean name", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Expenses",
        cells: {
          A1: "Name", B1: "Amount",
          A2: "Rent", B2: "1200",
          A3: "Coffee", B3: "5",
          A4: "Books", B4: "40",
        },
      },
    ],
  });
  try {
    model.setSelectedCell(1, 2);
    model.setSelectedRange(1, 1, 4, 2);
    addView(model, "ascending");
    const sheets = model.getWorksheetsProperties();
    assert.equal(sheets.length, 2);
    assert.equal(sheets[1].name, "Expenses (A–Z)");
    // Header row stays on row 1, NOT sorted into data!
    assert.equal(model.getFormattedCellValue(1, 1, 1), "Name");
    assert.equal(model.getFormattedCellValue(1, 1, 2), "Amount");
    assert.equal(model.getFormattedCellValue(1, 2, 1), "Coffee");
    assert.equal(model.getFormattedCellValue(1, 4, 1), "Rent");
  } finally {
    model.free();
  }
});

test("dataRegionBounds and populatedCells discover deep and wide cells cleanly", () => {
  const model = openWorkbook({
    tabs: [
      {
        name: "Sparse",
        cells: {
          A1: "Start",
          B1: "Data",
          A2: "Row2",
          B2: "42",
          E5: "Separate",
          BA10: "Wide",
          A50000: "Deep",
        },
      },
    ],
  });
  try {
    assert.deepEqual(dataRegionBounds(model, 0, 1, 1), { top: 1, left: 1, bottom: 2, right: 2 });
    const { maxRow, maxCol } = populatedCells(model, 0);
    assert.equal(maxRow, 50000);
    assert.equal(maxCol, 53); // BA = 53
    const vals = sheetValues(model, 0);
    assert.equal(vals.A50000, "Deep");
    assert.equal(vals.BA10, "Wide");
    assert.equal(vals.E5, "Separate");
  } finally {
    model.free();
  }
});
