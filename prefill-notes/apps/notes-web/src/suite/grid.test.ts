import test from "node:test";
import assert from "node:assert/strict";
import { parseCSV, insert, csv, position, col } from "./grid.ts";
import { readFileSync } from "node:fs";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { addView, encode, openWorkbook, sheetValues } from "./workbook.ts";
import { readSelection, selectionFromRange, vizFrom } from "./viz.ts";
import { Vault } from "../crypto/vault.ts";

initSync({ module: readFileSync(new URL("wasm_bg.wasm", import.meta.resolve("@ironcalc/wasm-xlsx"))) });
function calculate(cells: Record<string, string>) {
  const model = openWorkbook({ tabs: [{ name: "Sheet 1", cells }] });
  try {
    return sheetValues(model, 0);
  } finally {
    model.free();
  }
}
test("quoted CSV and safe export", () => {
  const input = 'a,"b,c","d""e"\r\n"two\nlines",2,3';
  const cells = insert({}, parseCSV(input));
  assert.deepEqual(parseCSV(csv(cells)), parseCSV(input));
  assert.equal(csv({ A1: "=SUM(A2)" }), '"\'=SUM(A2)"');
});
test("ranges, precedence, cycles and conditional evaluation", () => {
  const result = calculate({
    A1: "4",
    A2: "6",
    A3: "=SUM($A$1:A2)*2+1",
    A4: '=IF(A3>=20,"yes",1/0)',
    B1: "=B2",
    B2: "=B1",
    C1: "=AVERAGE(A1:A2)",
    D1: "=COUNT(A1:A2)",
    E1: "=1/0",
  });
  assert.deepEqual(
    ["A1", "A2", "A3", "A4", "B1", "B2", "C1", "D1", "E1"].map((k) => result[k]),
    ["4", "6", "21", "yes", "#CIRC!", "#CIRC!", "5", "2", "#DIV/0!"],
  );
  assert.deepEqual(position(col(701) + "100000"), [701, 99999]);
});
test("10,000 rows by 20 populated columns", () => {
  const cells: Record<string, string> = {};
  for (let y = 1; y <= 10000; y++) for (let x = 0; x < 20; x++) cells[col(x) + y] = String(x + 1);
  cells.U1 = "=SUM(A1:T10000)";
  const result = calculate(cells);
  assert.equal(result.U1, "2100000");
  assert.equal(result.T10000, "20");
});
test("IronCalc migrates cross-sheet references, saves a single sealed workbook and round trips XLSX", async () => {
  const model = openWorkbook({
    tabs: [
      { name: "Totals", cells: { A1: "=ROUND(Costs!A1*1.2,2)" } },
      { name: "Costs", cells: { A1: "50", B1: "private item" } },
    ],
  });
  assert.equal(model.getFormattedCellValue(0, 1, 1), "60");
  assert.equal(model.flushSendQueue().length, 1);
  assert.equal(model.canUndo(), false);
  model.setUserInput(1, 1, 1, "75");
  assert.ok(model.flushSendQueue().length > 1);
  const vault = new Vault();
  await vault.createAccount("test workbook secret");
  const id = crypto.randomUUID();
  const ironcalc = encode(model);
  const cipher = await vault.sealRecord(id, { ironcalc });
  assert.ok(!cipher.includes(ironcalc));
  const [saved] = await vault.openRecords([{ id, ciphertext: cipher }]);
  const reopened = openWorkbook(saved as { ironcalc: string });
  assert.equal(reopened.getFormattedCellValue(0, 1, 1), "90");
  assert.equal(reopened.canUndo(), false);
  const imported = Model.fromXlsx(reopened.toXlsx(), "Workbook", "en", "UTC", "en");
  assert.equal(imported.getFormattedCellValue(1, 1, 2), "private item");
  assert.equal(imported.getFormattedCellValue(0, 1, 1), "90");
  for (const book of [model, reopened, imported]) book.free();
});

test("native sorted and matching sheets follow edits and preserve identifiers", () => {
  const model = openWorkbook({
    tabs: [{ name: "Studio's costs", cells: { A1: "3", A2: "1", A3: "3", B1: "0091", B2: "0082", B3: "0003" } }],
  });
  model.setSelectedRange(1, 1, 3, 2);
  addView(model, "ascending");
  assert.equal(model.getFormattedCellValue(1, 1, 2), "0082");
  model.setSelectedSheet(0);
  model.setSelectedCell(1, 1);
  model.setSelectedRange(1, 1, 3, 2);
  addView(model, "matching");
  assert.equal(model.getFormattedCellValue(2, 2, 2), "0003");
  model.setUserInput(0, 3, 2, "Changed");
  assert.equal(model.getFormattedCellValue(2, 2, 2), "Changed");
  model.free();
});

test("charts keep quarter labels for selected and suggested ranges", () => {
  const cells = { A1: "Quarter", B1: "Sales", A2: "Q1", B2: "20", A3: "Q2", B3: "35" };
  const model = openWorkbook({ tabs: [{ name: "Sales", cells }] });
  try {
    model.setSelectedRange(1, 1, 3, 2);
    for (const selection of [readSelection(model), selectionFromRange(model, 0, 1, 1, 3, 2)]) {
      assert.ok(selection);
      const chart = vizFrom(selection);
      assert.deepEqual(chart.labels, ["Q1", "Q2"]);
      assert.deepEqual(chart.series, [{ name: "Sales", values: [20, 35] }]);
    }
  } finally {
    model.free();
  }
});

test("charts distinguish text with digits from zero and numeric formula results", () => {
  const cells = { A1: "Room 101", B1: "0", A2: "002", B2: "=7-10", A3: "=1&2", B3: "4.5" };
  const model = openWorkbook({ tabs: [{ name: "Rooms", cells }] });
  try {
    const selection = selectionFromRange(model, 0, 1, 1, 3, 2);
    assert.ok(selection);
    assert.deepEqual(selection.cells.map((cell) => cell.value), [null, 0, null, -3, null, 4.5]);
    const chart = vizFrom(selection);
    assert.deepEqual(chart.labels, ["Room 101", "002", "12"]);
    assert.deepEqual(chart.values, [0, -3, 4.5]);
  } finally {
    model.free();
  }
});
