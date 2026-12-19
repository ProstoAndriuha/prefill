import assert from "node:assert/strict";
import test from "node:test";
import { selectionSummary } from "./grid.ts";

test("a partial range never reports its sampled values as selection statistics", () => {
  // A1 = 1, A2001 = 99: the sample stops before the last selected row.
  const sample = Array.from({ length: 2000 }, (_, i) => ({ value: i === 0 ? 1 : null }));
  assert.equal(selectionSummary(sample, 2001), "too-large");
  assert.equal(selectionSummary(sample, 100 * 21), "too-large");
  assert.deepEqual(selectionSummary(sample, 2000), { sum: 1, avg: 1, count: 1, min: 1, max: 1 });
});

test("smaller selections still summarize all numeric cells, including zero", () => {
  assert.deepEqual(selectionSummary([{ value: 0 }, { value: null }, { value: 8 }], 3),
    { sum: 8, avg: 4, count: 2, min: 0, max: 8 });
  assert.equal(selectionSummary([{ value: null }], 1), null);
});
