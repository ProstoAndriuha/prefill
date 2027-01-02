import assert from "node:assert/strict";
import test from "node:test";
import { shareProductLoad } from "../src/product-loader.ts";

test("render waits for the stylesheet started by prefetch", async () => {
  const css = Promise.withResolvers();
  let calls = 0;
  const load = shareProductLoad(async () => {
    if (++calls === 1) await css.promise;
    return "ready";
  });
  const warm = load();
  const render = load();
  assert.equal(render, warm);
  css.resolve();
  assert.equal(await render, "ready");
  assert.equal(calls, 1);
});

test("a failed CSS preload cannot be bypassed by a second import", async () => {
  const load = shareProductLoad(async () => { throw new Error("Unable to preload CSS for styles.css"); });
  const warm = load();
  await assert.rejects(warm, /Unable to preload CSS for styles.css/);
  assert.equal(load(), warm);
});

test("a failed module prefetch can still be retried", async () => {
  let calls = 0;
  const load = shareProductLoad(async () => {
    if (++calls === 1) throw new TypeError("fetch failed");
    return "ready";
  });
  await assert.rejects(load(), /fetch failed/);
  assert.equal(await load(), "ready");
});
