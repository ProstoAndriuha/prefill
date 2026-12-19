import assert from "node:assert/strict";
import { test } from "node:test";
import { docDate } from "./docs-date.ts";

test("docDate uses the local calendar day, not UTC, and spells the month", () => {
  assert.equal(docDate(new Date(2026, 11, 19, 23, 59)), "19 December 2026");
  assert.equal(docDate(new Date(2026, 0, 1, 0, 5)), "1 January 2026");
});
