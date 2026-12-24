import assert from "node:assert/strict";
import test from "node:test";
import {
  hasActiveNotebookFilters,
  resetNotebookFilters,
  type NotebookFilterState,
} from "./notebook-filters.ts";

test("resetNotebookFilters clears book, tag, location, mark type, and color while keeping search text", () => {
  const active: NotebookFilterState = {
    file: "book-1",
    tag: "#important",
    page: "12",
    q: "quantum",
    kind: "Highlight",
    color: "#f59e0b",
    top: 240,
  };

  assert.equal(hasActiveNotebookFilters(active, false), true);
  const reset = resetNotebookFilters(active);
  assert.deepEqual(reset, {
    file: "",
    tag: "",
    page: "",
    q: "quantum",
    kind: "",
    color: "",
    top: 240,
  });
  assert.equal(hasActiveNotebookFilters(reset, false), false);
});

test("reader notebook ignores library book filter and stays independent from library scope", () => {
  const store = new Map<string, NotebookFilterState>();
  const libraryState: NotebookFilterState = {
    file: "book-2",
    tag: "#ref",
    page: "3",
    q: "architecture",
    kind: "Note",
    color: "#3b82f6",
    top: 0,
  };
  const readerState: NotebookFilterState = {
    file: "",
    tag: "#chapter1",
    page: "5",
    q: "theorem",
    kind: "Highlight",
    color: "#f59e0b",
    top: 120,
  };

  store.set("library", libraryState);
  store.set("book-1", readerState);

  assert.equal(hasActiveNotebookFilters(readerState, true), true);
  store.set("book-1", resetNotebookFilters(readerState));

  // Reader filters are cleared while search text remains
  assert.deepEqual(store.get("book-1"), {
    file: "",
    tag: "",
    page: "",
    q: "theorem",
    kind: "",
    color: "",
    top: 120,
  });
  assert.equal(hasActiveNotebookFilters(store.get("book-1")!, true), false);

  // Library notebook state is untouched
  assert.deepEqual(store.get("library"), libraryState);
});

test("persisted reset state stays cleared after navigating away and returning", () => {
  const store = new Map<string, NotebookFilterState>();
  const initial: NotebookFilterState = {
    file: "book-1",
    tag: "#todo",
    page: "4",
    q: "summary",
    kind: "Bookmark",
    color: "#10b981",
    top: 50,
  };
  store.set("library", initial);
  store.set("library", resetNotebookFilters(store.get("library")!));

  // Simulate remount reading persisted state
  const restored = store.get("library")!;
  assert.equal(restored.q, "summary");
  assert.equal(restored.file, "");
  assert.equal(restored.tag, "");
  assert.equal(restored.page, "");
  assert.equal(restored.kind, "");
  assert.equal(restored.color, "");
});
