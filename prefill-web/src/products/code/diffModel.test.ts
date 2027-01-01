import { test } from "node:test";
import assert from "node:assert/strict";
import { changedRange, hunkRange, hunkText, isGeneratedReviewFile, orderReviewFiles, pairLines, parseDiff, reviewSummary } from "./diffModel.ts";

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

test("orders review files by findings, change size and path without mutating input", () => {
  const files = parseDiff("diff --git a/z b/z\n--- a/z\n+++ b/z\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/b b/b\n--- a/b\n+++ b/b\n@@ -1 +1,2 @@\n-x\n+y\n+z\n");
  assert.deepEqual(orderReviewFiles(files, { z: 2 }).map(f => f.path), ["z", "b", "a"]);
  assert.deepEqual(files.map(f => f.path), ["z", "a", "b"]);
  assert.equal(hunkText(files[0].hunks[0]), "@@ -1 +1 @@\n-a\n+b");
  assert.equal(hunkRange(files[0].hunks[0]), "old lines 1, new lines 1");
});

test("generated files follow source even when they have findings", () => {
  const files = parseDiff("diff --git a/dist/a.js b/dist/a.js\n--- a/dist/a.js\n+++ b/dist/a.js\n@@ -0,0 +1,2 @@\n+a\n+b\ndiff --git a/auth.ts b/auth.ts\n--- a/auth.ts\n+++ b/auth.ts\n@@ -1 +1 @@\n-x\n+y\n");
  assert.equal(isGeneratedReviewFile(files[0]), true);
  assert.deepEqual(orderReviewFiles(files, { "dist/a.js": 10 }).map(f => f.path), ["auth.ts", "dist/a.js"]);
  assert.equal(hunkRange(files[0].hunks[0]), "old lines after 0, new lines 1–2");
  assert.match(reviewSummary(files), /security/);
});

test("summary counts a standalone test.js without matching contest.js", () => {
  const files = parseDiff(["test.js", "contest.js"].map(path =>
    "diff --git a/" + path + " b/" + path + "\n--- a/" + path + "\n+++ b/" + path + "\n@@ -1 +1 @@\n-old\n+new\n").join(""));
  assert.match(reviewSummary(files), /including 1 test file\./);
});
