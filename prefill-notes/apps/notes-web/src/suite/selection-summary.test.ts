import assert from "node:assert/strict";
import test from "node:test";
import { selectionSummary } from "./grid.ts";
import { chartRange } from "./viz.ts";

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

test("a chart reads a 2,000-cell range and explains anything larger", () => {
  assert.deepEqual(chartRange(1, 1, 1000, 2), { top: 1, left: 1, bottom: 1000, right: 2, total: 2000, tooLarge: false });
  assert.equal(chartRange(1, 1, 1001, 2).total, 2002);
  assert.equal(chartRange(1, 1, 1001, 2).tooLarge, true);
  // 667 rows of 3 columns is 2,001 cells, so the final row would be partial.
  assert.equal(chartRange(1, 1, 667, 3).total, 2001);
  assert.equal(chartRange(1, 1, 667, 3).tooLarge, true);
  // A smaller selection charts again.
  assert.deepEqual(chartRange(1, 1, 10, 2), { top: 1, left: 1, bottom: 10, right: 2, total: 20, tooLarge: false });
});
