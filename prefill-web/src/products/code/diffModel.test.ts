import { test } from "node:test";
import assert from "node:assert/strict";
import { changedRange, pairLines, parseDiff } from "./diffModel.ts";

test("parses independent old and new line numbers across hunks", () => {
  const files = parseDiff("diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -4,3 +4,4 @@\n same\n-old\n+new\n+extra\n end\n@@ -20 +21 @@\n-x\n+y\n");
  assert.equal(files.length, 1);
  assert.equal(files[0].path, "src/a.ts");
  assert.equal(files[0].additions, 3);
  assert.equal(files[0].deletions, 2);
  assert.deepEqual(files[0].hunks[0].lines.map(l => [l.kind, l.oldLine, l.newLine]), [
    ["context", 4, 4], ["del", 5, undefined], ["add", undefined, 5], ["add", undefined, 6], ["context", 6, 7],
  ]);
  assert.equal(files[0].hunks[1].lines[1].newLine, 21);
});

test("new and deleted files retain their paths", () => {
  const files = parseDiff("diff --git a/new b/new\n--- /dev/null\n+++ b/new\n@@ -0,0 +1 @@\n+hello\ndiff --git a/old b/old\n--- a/old\n+++ /dev/null\n@@ -1 +0,0 @@\n-bye\n");
  assert.deepEqual(files.map(f => f.path), ["new", "old"]);
});

test("pairs changes and optionally hides whitespace-only edits", () => {
  const lines = parseDiff("--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-  foo\n-bar\n+foo\n+baz\n")[0].hunks[0].lines;
  assert.equal(pairLines(lines).length, 2);
  assert.equal(pairLines(lines, true).length, 1);
  assert.deepEqual(changedRange("hello world", "hello word"), [9, 10]);
});
