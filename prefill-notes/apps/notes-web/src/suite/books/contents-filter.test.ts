import assert from "node:assert/strict";
import test from "node:test";
import {
  filterOutlineEntries,
  filterPageLabels,
  type OutlineEntry,
} from "./contents-filter.ts";

test("filterOutlineEntries ignores case and surrounding spaces and preserves destinations and levels", () => {
  const outline: OutlineEntry[] = [
    { title: "Part I: Foundations", level: 0, page: 0 },
    { title: "Chapter 1: Introduction", level: 1, page: 4 },
    { title: "1.1 Overview", level: 2, page: 6 },
    { title: "Part II: Applications", level: 0, page: 40 },
    { title: "Chapter 1: Introduction", level: 1, page: 42 },
  ];

  const matches = filterOutlineEntries(outline, "  INTRODUCTION  ");
  assert.deepEqual(matches, [
    { title: "Chapter 1: Introduction", level: 1, page: 4, index: 1 },
    { title: "Chapter 1: Introduction", level: 1, page: 42, index: 4 },
  ]);

  // Duplicate titles keep their distinct original destinations
  assert.notEqual(matches[0].page, matches[1].page);
  assert.equal(matches[0].level, 1);
  assert.equal(matches[1].level, 1);

  // Clearing the query restores the full list
  assert.equal(filterOutlineEntries(outline, "").length, outline.length);
  assert.equal(filterOutlineEntries(outline, "   ").length, outline.length);
});

test("filterPageLabels filters PDF page and EPUB section labels while keeping original page indices", () => {
  const labels = ["Cover", "Preface", "Chapter 1: Setup", "Appendix A: Setup"];

  const matches = filterPageLabels(labels, "  setup ");
  assert.deepEqual(matches, [
    { label: "Chapter 1: Setup", page: 2 },
    { label: "Appendix A: Setup", page: 3 },
  ]);

  assert.deepEqual(filterPageLabels(labels, "nonexistent"), []);
  assert.equal(filterPageLabels(labels, "").length, labels.length);
});
