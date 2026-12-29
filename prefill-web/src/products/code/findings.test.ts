import test from "node:test";
import assert from "node:assert/strict";
import { parseFindings, reviewHistory, reviewPrompt } from "./findings.ts";

test("review findings use explicit anchors and ignore freeform output", () => {
  const result = parseFindings("- **[High]** `src/a b.ts:31` — Guard null\n[Low] bad:0 — invalid\ntext");
  assert.equal(result.length, 1);
  assert.equal(result[0].path, "src/a b.ts");
  assert.equal(result[0].line, 31);
});
test("only responses to review requests become reports", () => {
  const user = {kind:"user", body:reviewPrompt(["correctness"])};
  const reply = {kind:"assistant", body:"No findings."};
  assert.deepEqual(reviewHistory([reply,user,{kind:"tool",body:""},reply,user]), {waiting:true,reports:["No findings."]});
});
