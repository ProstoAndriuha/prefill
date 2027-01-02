import test from "node:test";
import assert from "node:assert/strict";
import { checksPrompt, checkResults } from "./readiness.ts";

test("check summaries require a matching snapshot and command activity", () => {
  const request = {kind:"user", body:checksPrompt("one")};
  const command = {kind:"tool", title:"bash", status:"ok", body:"done"};
  const response = {kind:"assistant", body:"Build passed - npm run build\nTests failed - npm test\nLint skipped - unavailable"};
  const items = [request, command, response];
  assert.equal(checkResults(items,"two").size,0);
  assert.equal(checkResults([request,response],"one").has("Build"),false);
  assert.equal(checkResults([...items,request],"one").size,0);
  assert.equal(checkResults([request,command,{kind:"user",body:"other"},response],"one").size,0);
  assert.equal(checkResults(items,"one").get("Tests")?.status,"failed");
  assert.equal(checkResults(items,"one").get("Build")?.evidence,"npm run build");
});
