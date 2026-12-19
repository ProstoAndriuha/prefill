import test from "node:test";
import assert from "node:assert/strict";
import { watchVisibleSync } from "../src/visible-sync.ts";

test("hidden tabs pause pulls, resume once and release listeners", async (t) => {
  let tick, calls = 0;
  globalThis.document = Object.assign(new EventTarget(), { hidden: true });
  globalThis.window = Object.assign(new EventTarget(), {
    setInterval(fn, delay) { assert.equal(delay, 15000); tick = fn; return 7; },
    clearInterval(id) { assert.equal(id, 7); tick = undefined; },
  });
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  const stop = watchVisibleSync(async () => { calls++; });
  tick();
  window.dispatchEvent(new Event("online"));
  assert.equal(calls, 0);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  assert.equal(calls, 1);
  await Promise.resolve();
  tick();
  assert.equal(calls, 2);
  await Promise.resolve();
  stop();
  assert.equal(tick, undefined);
  window.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 2);
});
