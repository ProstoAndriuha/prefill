import assert from "node:assert/strict";
import { test } from "node:test";
import { largeFileFilter } from "./large-files.ts";

const MB = 1024 * 1024;

test("Large files keeps its original strict 1 MB cutoff by default", () => {
  const matches = largeFileFilter("1")!;
  assert.deepEqual([0, MB, MB + 1].filter(matches), [MB + 1]);
});

test("preset and custom limits use the same units as Drive", () => {
  const sizes = [10 * MB, 12.5 * MB, 100 * MB, 101 * MB];
  assert.deepEqual(sizes.filter(largeFileFilter("10")!), sizes.slice(1));
  assert.deepEqual(sizes.filter(largeFileFilter("12.5")!), sizes.slice(2));
  assert.deepEqual(sizes.filter(largeFileFilter("100")!), sizes.slice(3));
});

test("an empty or invalid size is distinct from a valid filter with no results", () => {
  for (const value of ["", "0", "-1", "NaN", "Infinity", "1e999"]) {
    assert.equal(largeFileFilter(value), null);
  }
  assert.equal(largeFileFilter("500")!(100 * MB), false);
});
