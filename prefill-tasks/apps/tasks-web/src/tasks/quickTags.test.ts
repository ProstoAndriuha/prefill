import { test } from "node:test";
import assert from "node:assert/strict";
import { collectTags, parseQuick, quickTagText } from "./quick.ts";

test("quickTagText pre-fills the active tag view", () => {
  assert.equal(quickTagText(["work"]), "work");
  assert.equal(quickTagText([" Work ", "#home"]), "work home");
  assert.equal(quickTagText(undefined), "");
});

test("collectTags keeps the active tag and deduplicates the same tag typed in the title", () => {
  const parsed = parseQuick("Call Alex #work #urgent");
  assert.deepEqual(parsed, { title: "Call Alex", tags: ["work", "urgent"] });
  const all = collectTags(parsed.tags, quickTagText(["work"]));
  assert.deepEqual(all, ["work", "urgent"]);
});

test("a default tag can be removed before submitting", () => {
  const parsed = parseQuick("Call Alex #urgent");
  assert.deepEqual(collectTags(parsed.tags, ""), ["urgent"]);
});
