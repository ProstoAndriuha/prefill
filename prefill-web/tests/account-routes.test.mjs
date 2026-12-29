import test from "node:test";
import assert from "node:assert/strict";
import { canonicalPath, isSuiteAuth, productFromPath, PRODUCT_IDS } from "../src/product.ts";
import worker from "../../prefill-home/worker.js";

test("repair a cached Notes Code redirect without matching unrelated Notes pages", () => {
  assert.equal(canonicalPath("/notes/code/"), "/code/");
  assert.equal(canonicalPath("/notes/code/login"), "/code/login");
  assert.equal(canonicalPath("/notes/codebook"), "/notes/codebook");
  for (const id of PRODUCT_IDS) assert.equal(productFromPath("/" + id + "/login"), id);
});

test("neutral auth routes serve the shared shell and preserve plan intent", async t => {
  t.mock.method(globalThis, "fetch", async req => new Response(req.url));
  for (const route of ["login", "signup", "recover"]) {
    const path = "/" + route;
    assert.equal(isSuiteAuth(path), true);
    assert.equal(productFromPath(path), "drive");
    const response = await worker.fetch(new Request("https://prefill.here" + path + "?plan=pro&period=year"), {});
    assert.equal(await response.text(), "https://notes.prefill.here/drive" + path + "?plan=pro&period=year");
  }
  assert.equal(isSuiteAuth("/login/other"), false);
});

test("Code never redirects to a Notes product path", async t => {
  t.mock.method(globalThis, "fetch", async req => {
    assert.equal(new URL(req.url).pathname, "/code");
    return new Response(null, { status: 308, headers: {location: "/code/"} });
  });
  const response = await worker.fetch(new Request("https://prefill.here/code"), {});
  assert.equal(response.headers.get("location"), "/code/");
});
