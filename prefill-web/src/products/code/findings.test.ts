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

import { findingId, reconcileFindings, transition, reviewSummary, verificationPrompt, verificationResults } from "./findings.ts";

const structured = (line = 4) => JSON.stringify({ summary: "Changes guard access", findings: [
  { severity: "high", category: "Security", path: "src/a.ts", line, body: "Missing guard", evidence: "Unauthenticated access", suggestion: "Check session", diff: "+ guard()" },
] });

test("structured reports validate anchors and preserve evidence and summary", () => {
  const [finding] = parseFindings("```json\n" + structured() + "\n```");
  assert.equal(finding.severity, "High");
  assert.equal(finding.evidence, "Unauthenticated access");
  assert.equal(finding.diff, "+ guard()");
  assert.equal(reviewSummary(structured()), "Changes guard access");
  const invalid = JSON.stringify({ findings: [
    {severity: "High", category: "Security", path: "../secret", line: 1, body: "x"},
    {severity: "High", category: "Security", path: "src/a", line: 0, body: "x"},
    {severity: "Critical", category: "Security", path: "src/a", line: 1, body: "x"},
  ] });
  assert.deepEqual(parseFindings(invalid), []);
});
test("triage survives line shifts and scoped reports retain unrelated records", () => {
  const first = parseFindings(structured());
  const records = reconcileFindings([], first, "a");
  const dismissed = [transition(records[0], "Dismissed", "today")];
  const moved = reconcileFindings(dismissed, parseFindings(structured(19)), "b");
  assert.equal(moved[0].finding.id, first[0].id);
  assert.equal(moved[0].finding.line, 19);
  assert.equal(moved[0].status, "Dismissed");
  assert.equal(moved[0].history.at(-1)?.at, "today");
  assert.equal(reconcileFindings(moved, [], "c").length, 1);
  const resolved = [transition(records[0], "Resolved")];
  assert.equal(reconcileFindings(resolved, first, "b")[0].status, "Open");
  assert.equal(findingId("src/a.ts", " Missing  guard ", "Security"), first[0].id);
});
test("scoped requests and independent verification retain their metadata", () => {
  const request = reviewPrompt(["Security"], "1-a-b", "src/auth");
  assert.equal(reviewRecords([{kind: "user", body: request}, {kind: "assistant", body: structured()}]).reports[0].scope, "src/auth");
  const record = reconcileFindings([], parseFindings(structured()))[0];
  const verify = verificationPrompt([record]);
  const response = JSON.stringify({verifications: [{id: record.finding.id, passed: true, evidence: "Guard tested"}, {id: "x", passed: true}]});
  assert.deepEqual(verificationResults([{kind: "user", body: verify}, {kind: "assistant", body: response}]), [{id: record.finding.id, passed: true, evidence: "Guard tested"}]);
});

test("only covered findings become outdated after a scoped review", () => {
  const finding = parseFindings(structured());
  const records = reconcileFindings([], finding, "a", "src/auth", ["Security"]);
  assert.equal(reconcileFindings(records, [], "b", "src/ui", ["Security"])[0].status, "Open");
  assert.equal(reconcileFindings(records, [], "b", "src/auth", ["Frontend"])[0].status, "Open");
  assert.equal(reconcileFindings(records, [], "b", "src/auth", ["Security"])[0].status, "Outdated");
});
test("invalid reports cannot certify a review and verification is request-bound", async () => {
  const {validReview} = await import("./findings.ts");
  assert.equal(validReview("I could not inspect the code"), false);
  assert.equal(validReview('{"findings":[{"severity":"High"}]}'), false);
  assert.equal(validReview('{"findings":[]}'), true);
  const record = reconcileFindings([], parseFindings(structured()))[0];
  const prompt = verificationPrompt([record], "first");
  const response = JSON.stringify({verifications: [{id: record.finding.id, passed: true, evidence: "tested"}]});
  assert.deepEqual(verificationResults([{kind:"user", body:prompt}, {kind:"assistant", body:response}], "second"), []);
});
