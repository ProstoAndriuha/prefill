import assert from "node:assert/strict";
import { test } from "node:test";
import { moveWouldCycle, type MoveNode } from "./move.ts";

const nodes: MoveNode[] = [
  { id: "a", parent: "" },
  { id: "b", parent: "a" },
  { id: "c", parent: "b" },
  { id: "file", parent: "a" },
  { id: "x", parent: "" },
];

test("a folder cannot move into itself or any of its descendants", () => {
  const checked = new Set(["a"]);
  assert.equal(moveWouldCycle(nodes, checked, "a"), true);
  assert.equal(moveWouldCycle(nodes, checked, "b"), true);
  assert.equal(moveWouldCycle(nodes, checked, "c"), true);
  assert.equal(moveWouldCycle(nodes, checked, "x"), false);
  assert.equal(moveWouldCycle(nodes, checked, ""), false);
});

test("a mixed selection only blocks destinations inside a selected folder", () => {
  const checked = new Set(["a", "file"]);
  assert.equal(moveWouldCycle(nodes, checked, "b"), true);
  assert.equal(moveWouldCycle(nodes, checked, "c"), true);
  assert.equal(moveWouldCycle(nodes, checked, "x"), false);
  assert.equal(moveWouldCycle(nodes, checked, ""), false);
});

test("a selection of files alone can move anywhere", () => {
  const checked = new Set(["file"]);
  for (const target of ["", "a", "b", "c", "x"]) assert.equal(moveWouldCycle(nodes, checked, target), false);
});

test("a valid move keeps the subtree reachable after reload", () => {
  const checked = new Set(["b"]);
  assert.equal(moveWouldCycle(nodes, checked, "x"), false);
  const moved = nodes.map((n) => (checked.has(n.id) ? { ...n, parent: "x" } : n));
  assert.equal(moved.find((n) => n.id === "c")?.parent, "b");
  const parents = new Map(moved.map((n) => [n.id, n.parent]));
  const path: string[] = [];
  let at = "c";
  while (at) {
    path.push(at);
    at = parents.get(at) ?? "";
  }
  assert.deepEqual(path, ["c", "b", "x"]);
});
