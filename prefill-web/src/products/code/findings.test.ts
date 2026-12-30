import test from "node:test";
import assert from "node:assert/strict";
import { parseFindings, reviewFingerprint, reviewHistory, reviewPrompt, reviewRecords } from "./findings.ts";

test("review findings use explicit anchors and ignore freeform output", () => {
  const result = parseFindings("- **[High]** `src/a b.ts:31` — Guard null\n[Low] bad:0 — invalid\ntext");
  assert.equal(result.length, 1);
  assert.equal(result[0].path, "src/a b.ts");
  assert.equal(result[0].line, 31);
});

test("reports retain the diff snapshot from their own request", () => {
  const first = reviewFingerprint("+old");
  const second = reviewFingerprint("+new");
  assert.notEqual(first, second);
  assert.equal(first, reviewFingerprint("+old"));
  const records = reviewRecords([
    { kind: "user", body: reviewPrompt(["Correctness"], first) },
    { kind: "tool", body: "read" },
    { kind: "assistant", body: "No findings." },
    { kind: "user", body: reviewPrompt(["Security"], second) },
    { kind: "assistant", body: "[High] src/a.ts:1 — Guard null" },
    { kind: "user", body: reviewPrompt(["Tests"]) },
    { kind: "assistant", body: "No findings." },
  ]);
  assert.deepEqual(records.reports.map(r => r.fingerprint), [first, second, undefined]);
  assert.equal(records.waiting, false);
});
test("only responses to review requests become reports", () => {
  const user = {kind:"user", body:reviewPrompt(["correctness"])};
  const reply = {kind:"assistant", body:"No findings."};
  assert.deepEqual(reviewHistory([reply,user,{kind:"tool",body:""},reply,user]), {waiting:true,reports:["No findings."]});
});
