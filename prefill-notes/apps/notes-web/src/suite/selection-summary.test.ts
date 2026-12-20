import assert from "node:assert/strict";
import test from "node:test";
import { selectionSummary } from "./grid.ts";
import { chartRange, populatedBlock } from "./viz.ts";

test("a partial range never reports its sampled values as selection statistics", () => {
  // A1 = 1, A2001 = 99: the sample stops before the last selected row.
  const sample = Array.from({ length: 2000 }, (_, i) => ({ value: i === 0 ? 1 : null }));
  assert.equal(selectionSummary(sample, 2001), "too-large");
  assert.equal(selectionSummary(sample, 100 * 21), "too-large");
  assert.deepEqual(selectionSummary(sample, 2000), { sum: 1, avg: 1, count: 1, min: 1, max: 1, median: 1 });
});

test("smaller selections still summarize all numeric cells, including zero", () => {
  assert.deepEqual(selectionSummary([{ value: 0 }, { value: null }, { value: 8 }], 3),
    { sum: 8, avg: 4, count: 2, min: 0, max: 8, median: 4 });
  assert.equal(selectionSummary([{ value: null }], 1), null);
});

test("selection median ignores blanks and keeps the original order", () => {
  const cells = [90, null, 1, 2].map((value) => ({ value }));
  assert.deepEqual(selectionSummary(cells, cells.length),
    { sum: 93, avg: 31, count: 3, min: 1, max: 90, median: 2 });
  assert.deepEqual(cells.map(({ value }) => value), [90, null, 1, 2]);
});

test("an even selection averages its two middle values", () => {
  const cells = [20, 2, 9, 1].map((value) => ({ value }));
  assert.deepEqual(selectionSummary(cells, cells.length),
    { sum: 32, avg: 8, count: 4, min: 1, max: 20, median: 5.5 });
  assert.deepEqual(cells.map(({ value }) => value), [20, 2, 9, 1]);
  assert.deepEqual(selectionSummary([{ value: 0 }], 1),
    { sum: 0, avg: 0, count: 1, min: 0, max: 0, median: 0 });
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

function workbook(rectangles: number[][]) {
  let reads = 0;
  function filled(row: number, column: number) {
    return rectangles.some(([top, left, bottom, right]) =>
      row >= top && row <= bottom && column >= left && column <= right);
  }
  return {
    get reads() { return reads; },
    getFormattedCellValue(_sheet: number, row: number, column: number) {
      reads++;
      return filled(row, column) ? "value" : "";
    },
  };
}

test("a suggested chart includes the cursor and the full table beyond row 200", () => {
  assert.deepEqual(populatedBlock(workbook([[1, 1, 201, 2]]), 0, 201, 2), chartRange(1, 1, 201, 2));
});

test("a suggested chart can start at column AO, ignoring a separate table", () => {
  const model = workbook([[1, 1, 5, 2], [13, 41, 16, 42]]);
  assert.deepEqual(populatedBlock(model, 0, 14, 41), chartRange(13, 41, 16, 42));
  assert.equal(populatedBlock(model, 0, 10, 40), null);
});

test("a large suggested chart warns rather than returning a partial chart", () => {
  const model = workbook([[1, 1, 2000, 3]]);
  assert.equal(populatedBlock(model, 0, 1, 1)?.tooLarge, true);
  assert.ok(model.reads <= 4 * 2000 + 1, "discovery should not scan the whole workbook");
  assert.deepEqual(populatedBlock(workbook([[1, 1, 1000, 2]]), 0, 1000, 2), chartRange(1, 1, 1000, 2));
});

test("an unconnected region inside a suggested rectangle requires manual selection", () => {
  const model = workbook([[1, 1, 5, 1], [5, 1, 5, 5], [2, 4, 2, 4]]);
  assert.equal(populatedBlock(model, 0, 1, 1), null);
});
