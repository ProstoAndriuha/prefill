import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { CatalogError, searchCatalog, type SearchOptions } from "./catalog.ts";

const options: SearchOptions = { source: "standard", q: "Persuasion", page: 1, language: "", genre: "", sort: "popular" };
const ok = () => Response.json({ source: "standard", books: [], next_page: null });
const busy = (seconds: number) => Response.json({}, { status: 429, headers: { "Retry-After": String(seconds) } });

function setup(t: TestContext, day: number, responses: Array<() => Response>) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 11, day) });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    const response = responses.shift();
    assert.ok(response, "unexpected fetch");
    return response();
  });
  return calls;
}

test("an immediate Discover search retries once after the shelf uses the provider slot", async (t) => {
  const calls = setup(t, 1, [ok, () => busy(1), ok]);
  const signal = new AbortController().signal;
  await searchCatalog({ ...options, q: "" }, signal);
  const result = searchCatalog(options, signal);
  await flush();
  t.mock.timers.tick(999);
  await flush();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(100);
  assert.equal((await result).source, "standard");
  assert.equal(calls.length, 3);
  assert.equal(calls[1], calls[2]);
  await searchCatalog(options, signal);
  assert.equal(calls.length, 3, "warm pages do not retry");
});

test("a new search cancels the old retry and observes the same provider cooldown", async (t) => {
  const calls = setup(t, 2, [() => busy(2), ok]);
  const old = new AbortController();
  const cancelled = assert.rejects(searchCatalog(options, old.signal), { name: "AbortError" });
  await flush();
  old.abort();
  await cancelled;
  const result = searchCatalog({ ...options, q: "Emma" }, new AbortController().signal);
  await flush();
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(calls.length, 1);
  t.mock.timers.tick(100);
  await result;
  assert.equal(calls.length, 2);
  assert.match(calls[1], /q=Emma/);
});

test("repeated short limits return to manual retry without looping", async (t) => {
  const calls = setup(t, 3, [() => busy(1), () => busy(1)]);
  const rejected = assert.rejects(searchCatalog(options, new AbortController().signal), CatalogError);
  await flush();
  t.mock.timers.tick(1100);
  await rejected;
  t.mock.timers.tick(60000);
  assert.equal(calls.length, 2);
});

test("long provider backoff does not auto-retry or block a different source", async (t) => {
  const calls = setup(t, 4, [() => busy(60), ok]);
  const signal = new AbortController().signal;
  await assert.rejects(searchCatalog(options, signal), { retryAt: Date.now() + 60000 });
  await assert.rejects(searchCatalog({ ...options, q: "Emma" }, signal), CatalogError);
  await searchCatalog({ ...options, source: "gutenberg" }, signal);
  assert.equal(calls.length, 2);
  assert.match(calls[1], /source=gutenberg/);
});

test("a temporary server error does not trigger a rate limit retry", async (t) => {
  const calls = setup(t, 5, [() => Response.json({ retry_after_secs: 1 }, { status: 503 })]);
  await assert.rejects(searchCatalog(options, new AbortController().signal), CatalogError);
  t.mock.timers.tick(3000);
  assert.equal(calls.length, 1);
});
