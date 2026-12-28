import test from "node:test";
import assert from "node:assert/strict";
import { recordedChanges } from "./diffStats.ts";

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
