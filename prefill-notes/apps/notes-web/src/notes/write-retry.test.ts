import assert from "node:assert/strict";
import { test } from "node:test";
import { isRateLimitError, parseRetryAfterMs, WriteRetryCoordinator, type TimerHandle, type WriteRetryClock } from "../../../../../prefill-web/src/write-retry.ts";

function fakeClock(start = 1000) {
  let now = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: WriteRetryClock = {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, ms), fn });
      return id as unknown as TimerHandle;
    },
    clearTimeout(h) {
      timers.delete(h as unknown as number);
    },
  };
  return {
    clock,
    get scheduledCount() {
      return timers.size;
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...timers.entries()]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
  };
}

test("parseRetryAfterMs reads body seconds and Retry-After header", () => {
  assert.equal(parseRetryAfterMs(null, 45), 45_000);
  assert.equal(parseRetryAfterMs("12", undefined), 12_000);
  assert.equal(parseRetryAfterMs("0", undefined), undefined);
  assert.equal(parseRetryAfterMs(null, undefined), undefined);
});

test("multi-page import respects Retry-After, coordinates one timer, keeps newest edits, and excludes permanent 4xx", async () => {
  const clk = fakeClock(10_000);
  const dirty = new Map<string, string>([
    ["p1", "v1"],
    ["p2", "v1"],
    ["p3", "v1"],
  ]);
  const saved = new Map<string, string>();
  const waitingSnapshots: number[] = [];
  let limitResetAt = 15_000;

  const coord = new WriteRetryCoordinator({
    clock: clk.clock,
    onWaitingChange: (pending) => waitingSnapshots.push(pending),
    writeOne: async (id) => {
      const payload = dirty.get(id);
      if (!payload) return;
      if (clk.clock.now() < limitResetAt) {
        coord.deferAfterRateLimit(id, limitResetAt - clk.clock.now());
        return;
      }
      saved.set(id, payload);
      dirty.delete(id);
      coord.drop(id);
    },
  });

  // First record hits 429 with 5s Retry-After.
  coord.deferAfterRateLimit("p1", 5_000);
  assert.equal(clk.scheduledCount, 1);

  // Remaining pages enqueue behind the same single timer without firing a second burst.
  assert.equal(coord.enqueueIfCoolingDown("p2"), true);
  assert.equal(coord.enqueueIfCoolingDown("p3"), true);
  assert.equal(clk.scheduledCount, 1);
  assert.equal(coord.pendingCount, 3);
  assert.ok(waitingSnapshots.includes(3));

  // User edits p2 while waiting; only the newest payload is kept and written once.
  dirty.set("p2", "v2-edited-while-waiting");
  assert.equal(coord.enqueueIfCoolingDown("p2"), true);
  assert.equal(coord.pendingCount, 3);

  // Permanent 4xx validation error stays out of the retry queue.
  assert.equal(isRateLimitError({ status: 400, code: "invalid_payload" }), false);
  assert.equal(isRateLimitError({ status: 429, code: "rate_limited" }), true);

  // Advance past the reset boundary — drain resumes automatically without another keystroke.
  clk.advance(5_000);
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(dirty.size, 0);
  assert.equal(coord.pendingCount, 0);
  assert.deepEqual(Object.fromEntries(saved), {
    p1: "v1",
    p2: "v2-edited-while-waiting",
    p3: "v1",
  });
});

test("a later 429 extends the cooldown without stranding queued records", async () => {
  const clk = fakeClock();
  const writes: string[] = [];
  const coord = new WriteRetryCoordinator({
    clock: clk.clock,
    writeOne: async (id) => { writes.push(id); },
  });
  coord.deferAfterRateLimit("first", 1000);
  clk.advance(500);
  coord.deferAfterRateLimit("second", 2000);
  clk.advance(1000);
  assert.deepEqual(writes, []);
  assert.equal(clk.scheduledCount, 1);
  clk.advance(1000);
  await Promise.resolve();
  assert.deepEqual(writes, ["first", "second"]);
  assert.equal(clk.scheduledCount, 0);
});
