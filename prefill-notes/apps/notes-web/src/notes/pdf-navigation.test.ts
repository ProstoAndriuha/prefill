import assert from "node:assert/strict";
import test from "node:test";
import { pdfPageOnCommit } from "./pdf-navigation.ts";

test("an empty or invalid draft does not navigate", () => {
  for (const draft of ["", " ", "-", "1.5", "Infinity", "NaN"]) {
    assert.equal(pdfPageOnCommit(draft, 20), null);
  }
});

test("a valid page number is committed and clamped to the document", () => {
  assert.equal(pdfPageOnCommit("12", 20), 12);
  assert.equal(pdfPageOnCommit("0", 20), 1);
  assert.equal(pdfPageOnCommit("-4", 20), 1);
  assert.equal(pdfPageOnCommit("99", 20), 20);
});
