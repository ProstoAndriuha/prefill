import test from "node:test";
import assert from "node:assert/strict";
import { recordedChanges, turnEdits } from "./diffStats.ts";

const patch = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,2 +1,3 @@",
  " unchanged",
  "-old",
  "+new",
  "+extra",
  "diff --git a/src/b.ts b/src/b.ts",
  "--- a/src/b.ts",
  "+++ b/src/b.ts",
  "@@ -0,0 +1 @@",
  "+created",
].join("\n");

test("counts complete edit hunks per file and deduplicates repeated output", () => {
  const tool = { title: "edit_file", body: patch, status: "ok" };
  assert.deepEqual(recordedChanges([tool, tool]), [
    { path: "src/a.ts", additions: 2, deletions: 1 },
    { path: "src/b.ts", additions: 1, deletions: 0 },
  ]);
});

test("ignores failed tools, reads, and incomplete patches", () => {
  assert.deepEqual(recordedChanges([
    { title: "edit_file", body: patch, status: "error" },
    { title: "read_file", body: patch, status: "ok" },
    { title: "edit_file", body: "--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-old\n+new", status: "ok" },
  ]), []);
});

test("counts deleted files using the old path", () => {
  assert.deepEqual(recordedChanges([{
    title: "apply_patch", status: "ok", body: "--- a/x\n+++ /dev/null\n@@ -1 +0,0 @@\n-old",
  }]), [{ path: "x", additions: 0, deletions: 1 }]);
});

test("cloud edit confirmations support file-scoped reviews without invented patches", () => {
  const edit = {title:"edit_file",status:"ok",body:"edited math.js (exact match at line 1)"};
  const write = {title:"write_file",status:"ok",body:"wrote 42 bytes (2 lines) to src/name with spaces.js"};
  const result = turnEdits([edit, edit, write, {...write,status:"error",body:"wrote 1 bytes (1 lines) to failed.js"},
    {...edit,title:"bash",body:"edited ignored.js (exact match at line 1)"}]);
  assert.deepEqual(result.changes.map(c => c.path), ["math.js","src/name with spaces.js"]);
  assert.ok(result.changes.every(c=>c.countsUnknown));
  assert.deepEqual(result.patches, []);
});
