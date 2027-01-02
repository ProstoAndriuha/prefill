// Verify the public route contract on a local preview or a Docker rehearsal.
import assert from "node:assert/strict";
const port = process.argv[2] ?? process.env.PREFILL_PREVIEW_PORT ?? "19405";
assert.match(port, /^\d{1,5}$/);
assert.ok(Number(port) >= 1024 && Number(port) <= 65534, "Invalid local preview port");
const origin = "http://127.0.0.1:" + port;

async function check(path, expected) {
  const res = await fetch(origin + path, { redirect: "manual", signal: AbortSignal.timeout(10000) });
  assert.equal(res.status, expected, path + " returned " + res.status);
  return res;
}

const shell = await (await check("/notes/", 200)).text();
const entry = shell.match(/<script[^>]+src="(\/notes\/assets\/[^"]+\.js)"/)?.[1];
assert.ok(entry, "Missing shared entry script");
assert.match((await check(entry, 200)).headers.get("content-type"), /javascript/);
for (const id of ["notes", "drive", "docs", "sheets", "books", "journal", "tasks"]) {
  const base = "/" + id;
  assert.equal((await check(base, 308)).headers.get("location"), base + "/");
  for (const route of ["/", "/signup", "/recover"]) {
    assert.equal(await (await check(base + route, 200)).text(), shell, "Unexpected shell for " + base + route);
  }
  const manifest = await (await check(base + "/manifest.webmanifest", 200)).json();
  assert.equal(manifest.start_url, base + "/");
  assert.equal(manifest.scope, base + "/");
  assert.match((await check(base + "/favicon.svg", 200)).headers.get("content-type"), /image\/svg/);
  if (["notes", "journal", "tasks", "books"].includes(id)) {
    const worker = await check(base + "/sw.js", 200);
    assert.match(worker.headers.get("content-type"), /javascript/);
    assert.ok((await worker.text()).includes(entry), "Offline cache missing current entry for " + id);
  }
  await check(base + "/api/health", 200);
  await check(base + "/api/account/me", 401);
  await check(base + "/api/records?since=0", 401);
  await check(base + "/internal/session", 404);
}
console.log("All seven product routes serve one shell, scoped manifests and the expected public API.");
