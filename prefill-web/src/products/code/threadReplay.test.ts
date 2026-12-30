import test from "node:test";
import assert from "node:assert/strict";
import { historySnapshot, isStreamEvent, LatestHistoryRequests, mergeThreadEvents, ThreadReplayCache, type ReplaySnapshot } from "./threadReplay.ts";
import type { StreamEvent } from "./api.ts";

const event = (seq: number, kind = "done", payload: Record<string, unknown> = {}): StreamEvent => ({ seq, kind, payload });
const snapshot = (lastSeq: number, size: number): ReplaySnapshot => ({
  events: [event(lastSeq)], lastSeq, size, liveText: "", approval: null, hasMore: false, nextBeforeSeq: null,
});

test("foreground joins an in-flight prefetch and failed requests can retry", async () => {
  const requests = new LatestHistoryRequests<number>();
  let resolve!: (value: number) => void;
  let loads = 0;
  const background = requests.get("thread", () => {
    loads++;
    return new Promise<number>(done => { resolve = done; });
  });
  const foreground = requests.get("thread", () => { loads++; return Promise.resolve(2); });
  assert.equal(background, foreground);
  resolve(1);
  assert.equal(await foreground, 1);
  assert.equal(loads, 1);
  await assert.rejects(requests.get("thread", () => Promise.reject(new Error("offline"))));
  assert.equal(await requests.get("thread", () => Promise.resolve(3)), 3);
});

test("validates stream events and merges command acknowledgements in order", () => {
  assert.equal(isStreamEvent(event(2)), true);
  assert.equal(isStreamEvent({ seq: 1 }), false);
  const first = event(1);
  const ack = event(4, "user_prompt");
  assert.deepEqual(mergeThreadEvents([first, ack], [event(2), event(3), ack]).map(e => e.seq), [1, 2, 3, 4]);
});

test("restores the latest page presentation and pagination cursor", () => {
  const page = historySnapshot({
    events: [
      event(3, "approval_required", { id: "old" }),
      event(4, "state_changed", { state: "idle" }),
      event(5, "text_delta", { text: "hello" }),
      event(6, "approval_required", { id: "new", name: "edit" }),
    ],
    has_more: true, next_before_seq: 3, last_seq: 6,
  });
  assert.equal(page.liveText, "hello");
  assert.equal(page.approval?.id, "new");
  assert.equal(page.nextBeforeSeq, 3);
  assert.equal(page.hasMore, true);
  assert.equal(page.lastSeq, 6);
});

test("evicts least recently used snapshots by entry count and size", () => {
  const cache = new ThreadReplayCache(2, 25);
  cache.set("a", snapshot(1, 10));
  cache.set("b", snapshot(2, 10));
  assert.equal(cache.get("a")?.lastSeq, 1);
  cache.set("c", snapshot(3, 10));
  assert.equal(cache.get("b"), undefined);
  cache.set("d", snapshot(4, 20));
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("c"), undefined);
  assert.equal(cache.get("d")?.lastSeq, 4);
  cache.set("d", snapshot(5, 26));
  assert.equal(cache.get("d"), undefined);
});
