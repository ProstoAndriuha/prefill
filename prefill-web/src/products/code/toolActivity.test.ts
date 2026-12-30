import test from "node:test";
import assert from "node:assert/strict";
import { activitySummary, toolCategory, workedFor, toolLabel } from "./toolActivity.ts";

test("activity counts calls in order without guessing distinct files", () => {
  const names = ["Read", "grep", "read_file", "Glob", "exec_command", "apply_patch", "custom"];
  assert.equal(activitySummary(names.map(title => ({ title }))), "2 reads · 2 searches · 1 command · 1 edit · 1 tool call");
});

test("unknown tools retain a neutral label", () => {
  assert.equal(toolCategory().action, "Running tool");
  assert.equal(activitySummary([{}, {}]), "2 tool calls");
});

test("run summaries use the reported duration and skip missing times", () => {
  assert.equal(workedFor(314000), "Worked for 5m 14s");
  assert.equal(workedFor(59999), "Worked for 1m");
  assert.equal(workedFor(3605000), "Worked for 1h 5s");
  assert.equal(workedFor(), undefined);
  assert.equal(toolLabel("exec_command", true), "Running command");
  assert.equal(toolLabel("Read"), "Read file");
});
