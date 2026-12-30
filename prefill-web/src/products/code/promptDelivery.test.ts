import test from "node:test";
import assert from "node:assert/strict";
import { restoreDraft } from "./promptDelivery.ts";

test("failed sends preserve follow-up text and other threads", () => {
  const drafts = { a: "follow-up", b: "another task" };
  assert.deepEqual(restoreDraft(drafts, "a", "first"), { a: "first\n\nfollow-up", b: "another task" });
  assert.equal(drafts.a, "follow-up");
});

test("a failed send restores the submission only once", () => {
  const restored = restoreDraft({}, "a", "first");
  assert.deepEqual(restored, { a: "first" });
  assert.equal(restoreDraft(restored, "a", "first"), restored);
});
