import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { initSync } from "@ironcalc/wasm-xlsx";
import { validateWorkspaceFile, workspaceFileType } from "./import-formats.ts";
import { importWorkbook, openWorkbook } from "./workbook.ts";

const wasm = new URL("wasm_bg.wasm", import.meta.resolve("@ironcalc/wasm-xlsx"));
initSync({ module: readFileSync(wasm) });

test("workspace imports recognize exported document and spreadsheet formats", () => {
  for (const name of ["proposal.DOCX", "report.odt", "notes.markdown", "notes.md", "text.txt", "page.html"]) {
    assert.equal(workspaceFileType(name), "docs");
    validateWorkspaceFile({ name, size: 100 }, "docs");
  }
  for (const name of ["budget.xlsx", "budget.ods", "table.csv", "table.tsv"]) {
    assert.equal(workspaceFileType(name), "sheets");
    validateWorkspaceFile({ name, size: 100 }, "sheets");
  }
  assert.throws(() => validateWorkspaceFile({ name: "shortcut.gdoc", size: 10 }, "docs"), /Download|download/);
  assert.throws(() => validateWorkspaceFile({ name: "book.xlsx", size: 11 * 1024 * 1024 }, "sheets"), /10 MB/);
  assert.throws(() => validateWorkspaceFile({ name: "book.xlsx", size: 10 }, "docs"), /DOCX/);
});

test("CSV and TSV imports preserve quoted cells, identifiers and formulas", async () => {
  for (const [name, content] of [
    ["data.csv", 'ID,Amount,Total\n001,12,=B2*2'],
    ["data.tsv", 'ID\tAmount\tTotal\n001\t12\t=B2*2'],
  ]) {
    const encoded = await importWorkbook(new File([content], name));
    const model = openWorkbook({ ironcalc: encoded });
    try {
      assert.equal(model.getFormattedCellValue(0, 2, 1), "001");
      assert.equal(model.getFormattedCellValue(0, 2, 3), "24");
    } finally { model.free(); }
  }
});

test("Excel round trip preserves sheet names and formulas", async () => {
  const original = openWorkbook({ tabs: [
    { name: "Budget", cells: { A1: "Cost", A2: "12", B2: "=A2*2" } },
    { name: "Notes", cells: { A1: "Review" } },
  ] });
  let xlsx: Uint8Array;
  try { xlsx = original.toXlsx(); } finally { original.free(); }
  const encoded = await importWorkbook(new File([new Uint8Array(xlsx)], "budget.xlsx"));
  const result = openWorkbook({ ironcalc: encoded });
  try {
    assert.deepEqual(result.getWorksheetsProperties().map((s) => s.name), ["Budget", "Notes"]);
    assert.equal(result.getFormattedCellValue(0, 2, 2), "24");
    assert.equal(result.getFormattedCellValue(1, 1, 1), "Review");
  } finally { result.free(); }
});
