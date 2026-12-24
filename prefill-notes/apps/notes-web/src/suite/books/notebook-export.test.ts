import assert from "node:assert/strict";
import test from "node:test";
import type { Mark } from "./model.ts";
import {
  buildNotebookExport,
  describeExportSelection,
  type NotebookExportRow,
} from "./notebook-export.ts";

function makeMark(id: string, overrides: Partial<Mark> = {}): Mark {
  return {
    id,
    kind: "Highlight",
    page: 0,
    color: "#f59e0b",
    quote: `Quote ${id}`,
    note: `Private note ${id}`,
    tags: "#study",
    sketch: [{ points: [[0, 0], [1, 1]], color: "#000", width: 2 }],
    created: 1,
    updated: 1,
    ...overrides,
  };
}

function makeRow(id: string, overrides: Partial<Mark> = {}): NotebookExportRow {
  return {
    m: makeMark(id, overrides),
    bookKey: "book-1",
    name: "Test Book",
  };
}

test("fully hidden selection disables export and returns null for Markdown and JSON", () => {
  const filteredRows = [makeRow("bookmark-1", { kind: "Bookmark", quote: "", note: "" })];
  const chosen = ["highlight-1"];

  const state = describeExportSelection(filteredRows, chosen);
  assert.equal(state.selectedCount, 1);
  assert.equal(state.matchingSelectedCount, 0);
  assert.equal(state.exportableCount, 0);
  assert.equal(state.canExport, false);
  assert.equal(state.statusText, "0 of 1 selected match the current filters.");

  assert.equal(
    buildNotebookExport(filteredRows, chosen, { json: false, includeNotes: true, origin: "https://app.test" }),
    null,
  );
  assert.equal(
    buildNotebookExport(filteredRows, chosen, { json: true, includeNotes: true, origin: "https://app.test" }),
    null,
  );
});

test("clearing selection restores export of all filtered entries", () => {
  const filteredRows = [
    makeRow("bookmark-1", { kind: "Bookmark", quote: "", note: "Bookmark note" }),
    makeRow("bookmark-2", { kind: "Bookmark", quote: "", note: "" }),
  ];

  const state = describeExportSelection(filteredRows, []);
  assert.equal(state.canExport, true);
  assert.equal(state.exportableCount, 2);
  assert.equal(state.statusText, null);

  const md = buildNotebookExport(filteredRows, [], { json: false, includeNotes: true, origin: "https://app.test" });
  assert.ok(md);
  assert.equal(md.count, 2);
  assert.match(md.text, /#bookmark-1/);
  assert.match(md.text, /#bookmark-2/);

  const json = buildNotebookExport(filteredRows, [], { json: true, includeNotes: true, origin: "https://app.test" });
  assert.ok(json);
  assert.equal(JSON.parse(json.text).length, 2);
});

test("partially visible selection exports only visible selected entries without broadening", () => {
  const filteredRows = [makeRow("h1"), makeRow("h2")];
  const chosen = ["h1", "hidden-h3"];

  const state = describeExportSelection(filteredRows, chosen);
  assert.equal(state.selectedCount, 2);
  assert.equal(state.matchingSelectedCount, 1);
  assert.equal(state.exportableCount, 1);
  assert.equal(state.canExport, true);
  assert.equal(state.statusText, "1 of 2 selected match the current filters.");

  const md = buildNotebookExport(filteredRows, chosen, { json: false, includeNotes: true, origin: "https://app.test" });
  assert.ok(md);
  assert.equal(md.count, 1);
  assert.match(md.text, /Quote h1/);
  assert.doesNotMatch(md.text, /Quote h2/);
  assert.doesNotMatch(md.text, /hidden-h3/);

  const json = buildNotebookExport(filteredRows, chosen, { json: true, includeNotes: true, origin: "https://app.test" });
  assert.ok(json);
  const parsed = JSON.parse(json.text);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, "h1");
});

test("disabling includeNotes excludes private notes and sketches in both Markdown and JSON", () => {
  const filteredRows = [makeRow("h1")];

  const md = buildNotebookExport(filteredRows, ["h1"], {
    json: false,
    includeNotes: false,
    origin: "https://app.test",
  });
  assert.ok(md);
  assert.match(md.text, /Quote h1/);
  assert.doesNotMatch(md.text, /Private note h1/);

  const json = buildNotebookExport(filteredRows, ["h1"], {
    json: true,
    includeNotes: false,
    origin: "https://app.test",
  });
  assert.ok(json);
  const parsed = JSON.parse(json.text);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].note, undefined);
  assert.equal(parsed[0].sketch, undefined);
});
