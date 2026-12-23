import { test } from "node:test";
import assert from "node:assert/strict";
import { format, bookKey, initial, merge, locate, progress, type Mark } from "./model.ts";
import type { Item } from "../storage";
const item: Item = { id: "file-id", source: "drive", version: 1, data: { type: "file", name: "Novel.EPUB", created: 0 } };
const key = bookKey(item);
const mark: Mark = { id: "a", kind: "Highlight", page: 1, updated: 1, color: "#ffe066" };
test("membership follows source and file ID across moves and renames", () => {
  assert.equal(format(item), "EPUB");
  assert.equal(bookKey({ ...item, data: { ...item.data, name: "new.epub", parent: "folder" } }), key);
  assert.notEqual(bookKey({ ...item, source: "notes" }), key);
  assert.equal(format({ ...item, data: { ...item.data, name: "paper", mime: "application/pdf" } }), "PDF");
  assert.equal(format({ ...item, data: { ...item.data, type: "folder" } }), "");
});
test("conflicting edits preserve a separate copy for review", () => {
  const base = { ...initial(key), marks: [mark] };
  const local = { ...base, marks: [{ ...mark, note: "one", updated: 2 }] };
  const remote = { ...base, title: "Book", marks: [{ ...mark, note: "two", updated: 3 }] };
  const combined = merge(remote, local, base);
  assert.equal(combined.title, "Book");
  assert.deepEqual(
    combined.marks.map((m) => m.note),
    ["two", "one"],
  );
  assert.ok(combined.marks[1].review);
  assert.notEqual(combined.marks[0].id, combined.marks[1].id);
});
test("an unrelated progress update never resurrects a removed mark", () => {
  const base = { ...initial(key), marks: [mark], total: 10 };
  const remote = { ...base, marks: [{ ...mark, deleted: true, updated: 3 }] };
  const merged = merge(remote, { ...base, page: 4, offset: 0.5 }, base);
  assert.equal(progress(merged), 45);
  assert.ok(merged.marks[0].deleted);
});
test("text anchors follow unique passages and reject ambiguous matches", () => {
  const seg = { page: 0, start: 0, end: 4, quote: "tide" };
  assert.equal(locate("tide goes out", seg), 0);
  assert.equal(locate("The tide", seg), 4);
  assert.equal(locate("A tide and a tide", seg), -1);
});

import { reattach } from "./anchors.ts";
import { bounds, contains, transformGroup } from "./geometry.ts";
test("a lasso selects a concave region, then scales and moves the group without clipping", () => {
  const polygon: [number, number][] = [
    [0, 0],
    [200, 0],
    [200, 50],
    [50, 50],
    [50, 200],
    [0, 200],
  ];
  assert.equal(contains(polygon, [150, 30]), true);
  assert.equal(contains(polygon, [120, 120]), false);
  const group: Mark[] = [
    {
      ...mark,
      points: [
        [10, 20],
        [50, 40],
      ],
    },
    { ...mark, id: "b", points: [[60, 60]] },
  ];
  const changed = transformGroup(group, 2000, 2000, 2);
  assert.deepEqual(bounds(changed), { x: 900, y: 920, right: 1000, bottom: 1000 });
  assert.deepEqual(group[0].points?.[0], [10, 20]);
});
test("replacement maps unique evidence across chapters and defers ambiguous marks", () => {
  const m = { ...mark, segments: [{ page: 1, start: 0, end: 4, quote: "tide" }] };
  const [moved] = reattach([m], ["before", "new text", "the tide"]);
  assert.equal(moved.page, 2);
  assert.equal(moved.segments?.[0].start, 4);
  assert.equal(moved.review, false);
  const [duplicate] = reattach([m], ["the tide", "tide"]);
  assert.equal(duplicate.review, true);
  assert.deepEqual(duplicate.segments, m.segments);
  assert.equal(reattach([{ ...mark, kind: "Pen", points: [[34, 55]] }], ["a"])[0].review, true);
});
