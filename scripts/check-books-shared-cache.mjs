// End-to-end Books discovery test against two real API processes.
//
// From prefill/, build `cargo build -p prefill-api`, start the disposable
// `node scripts/preview-db.mjs`, then run `node scripts/check-books-shared-cache.mjs`.
// Requires Docker access. Creates and removes only uniquely named test schemas
// in the loopback preview database. No production accounts or providers are used.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as httpServer } from "node:http";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const container = "prefill-monorepo-preview-19405";
const db = new URL("postgres://postgres@127.0.0.1:55493/prefill_preview");
const password = (await readFile(join(root, ".preview/postgres.env"), "utf8"))
  .match(/^POSTGRES_PASSWORD=(.+)$/m)?.[1];
assert.ok(password, "Missing preview database credentials");
db.password = password;
const published = execFileSync("docker", [
  "inspect", "-f", '{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostIp}}:{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}',
  container,
], { encoding: "utf8" }).trim();
assert.equal(published, "127.0.0.1:55493", "Use only the loopback preview database");

function sql(text) {
  return execFileSync("docker", [
    "exec", "-i", container, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
    "-U", "postgres", "-d", "prefill_preview",
  ], { input: "SET client_min_messages TO warning;\n" + text, encoding: "utf8" }).trim();
}
const listen = (server) => new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => resolve(server.address().port));
});
const close = (server) => new Promise((resolve, reject) => server.close((e) => e ? reject(e) : resolve()));
async function freePorts() {
  const servers = [netServer(), netServer()];
  const ports = await Promise.all(servers.map(listen));
  await Promise.all(servers.map(close));
  return ports;
}
async function until(check, label, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(100);
  }
  throw Error("Timed out waiting for " + label);
}

const calls = [];
let failStale = false;
const mock = httpServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const q = url.searchParams.get("search") || "";
  calls.push(q);
  if (url.pathname !== "/books/") {
    res.writeHead(404).end();
    return;
  }
  // The delay makes overlapping requests exercise the shared lease.
  await sleep(350);
  if (q === "force429" || (q === "stale-test" && failStale)) {
    res.writeHead(429, { "Retry-After": "4" }).end();
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
    count: 1, next: null, results: [{
      id: 1342, title: "Book " + q, copyright: false, languages: ["en"],
      authors: [{ name: "Austen, Jane" }],
      formats: { "application/epub+zip": "https://example.invalid/book.epub" },
    }],
  }));
});
const mockPort = await listen(mock);
const ports = await freePorts();
const suffix = randomBytes(8).toString("hex");
const apps = ["accounts", "notes", "drive", "journal", "tasks"];
const schemas = apps.map((app) => "booke2e_" + suffix + "_" + app);
const dir = await mkdtemp(join(tmpdir(), "prefill-books-e2e-"));
const authSecret = randomBytes(32).toString("hex");
const internalToken = randomBytes(32).toString("hex");
const base = "http://127.0.0.1:" + ports[0];
const appList = ["notes", "journal", "tasks", "drive", "docs", "sheets", "books"];
const files = [];
const children = new Set();
let created = false;

function start(port) {
  const child = spawn(join(root, "target/debug/prefill-api"), files, {
    cwd: dir,
    env: { PATH: process.env.PATH, PREFILL_BIND_ADDR: "127.0.0.1:" + port, RUST_LOG: "error" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  // Drain output without exposing credentials or session information.
  child.stdout.resume();
  child.stderr.resume();
  child.on("error", () => {});
  child.on("exit", () => children.delete(child));
  return child;
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  await exited;
}
async function ready(port, child) {
  await until(async () => {
    if (child.exitCode !== null || child.signalCode !== null) throw Error("API exited during startup");
    try { return (await fetch("http://127.0.0.1:" + port + "/drive/api/health")).ok; }
    catch { return false; }
  }, "API startup", 60000);
}
const token = (length) => randomBytes(length).toString("base64url");
async function search(port, cookie, q) {
  return fetch("http://127.0.0.1:" + port + "/drive/api/books/search?" +
    new URLSearchParams({ source: "gutenberg", q }), { headers: { cookie } });
}
function driveSql(text) { return sql("SET search_path TO " + schemas[2] + ";\n" + text); }
try {
  // Create all schemas in one transaction, so cleanup can never touch existing ones.
  sql("BEGIN;\n" + schemas.map((s) => "CREATE SCHEMA " + s + ";").join("\n") + "\nCOMMIT;");
  created = true;
  for (let i = 0; i < apps.length; i++) {
    const config = {
      DATABASE_URL: db.href, DATABASE_SCHEMA: schemas[i], APP_ID: apps[i],
      AUTH_SECRET: authSecret, INTERNAL_TOKEN: internalToken, COOKIE_SECURE: "false",
      REQUIRE_EMAIL_VERIFICATION: "false", PREFILL_GUTENBERG_REFRESH_ENABLED: "false",
      GUTENDEX_BASE_URL: "http://127.0.0.1:" + mockPort + "/",
      APPS: appList.map((app) => app + "=" + base + "/" + app +
        (apps.includes(app) ? "|http://127.0.0.1:" + ports[0] + "/" + app : "")).join(","),
    };
    const file = join(dir, apps[i] + ".env");
    await writeFile(file, Object.entries(config).map(([k, v]) => k + "=" + v).join("\n") + "\n", { mode: 0o600 });
    files.push(file);
  }
  let first = start(ports[0]);
  await ready(ports[0], first);
  const second = start(ports[1]);
  await ready(ports[1], second);

  // Real signup and session validation, using synthetic key material.
  const signup = await fetch(base + "/accounts/api/auth/signup", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "books-" + suffix + "@example.org", auth_key: token(32),
      kdf: { salt: token(16), opslimit: 3, memlimit_kib: 65536 },
      keys: { wrapped_account_key: token(72), recovery_wrapped_account_key: token(72),
        public_key: token(32), wrapped_private_key: token(72), recovery_auth_key: token(32) },
    }),
  });
  assert.equal(signup.status, 201, "Signup must use the real accounts API");
  const cookie = signup.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("prefill_session="), "Expected session cookie");
  assert.equal((await search(ports[1], "", "unauthenticated")).status, 401);
  assert.equal(calls.length, 0, "Unauthenticated requests must not reach upstream");

  const simultaneous = await Promise.all([
    search(ports[0], cookie, "coalesce"), search(ports[1], cookie, "coalesce"),
  ]);
  assert.deepEqual(simultaneous.map((r) => r.status), [200, 200]);
  const bodies = await Promise.all(simultaneous.map((r) => r.text()));
  assert.equal(bodies[0], bodies[1]);
  assert.deepEqual(calls, ["coalesce"], "Only one upstream request across instances");
  assert.deepEqual(simultaneous.map((r) => r.headers.get("x-prefill-catalog-cache")).sort(), ["hit", "miss"]);

  await stop(first);
  first = start(ports[0]);
  await ready(ports[0], first);
  const restored = await search(ports[0], cookie, "coalesce");
  assert.equal(restored.status, 200);
  assert.equal(restored.headers.get("x-prefill-catalog-cache"), "hit");
  assert.deepEqual(calls, ["coalesce"], "A restart must reuse the shared cache");

  // User limits apply across processes even for a fresh cache hit.
  driveSql("UPDATE discovery_limits SET hits = 240, window_start = clock_timestamp() WHERE scope LIKE 'user:%';");
  const limitedUser = await search(ports[1], cookie, "coalesce");
  assert.equal(limitedUser.status, 429);
  assert.ok(Number(limitedUser.headers.get("retry-after")) > 0);
  driveSql("UPDATE discovery_limits SET window_start = clock_timestamp() - interval '61 seconds' WHERE scope LIKE 'user:%';");
  assert.equal((await search(ports[0], cookie, "coalesce")).status, 200, "User window expires");

  // Immediate global pacing blocks a distinct miss from the other process.
  await sleep(1100);
  const paced = await search(ports[0], cookie, "paced");
  assert.equal(paced.status, 200);
  const throttled = await search(ports[1], cookie, "paced-other");
  assert.equal(throttled.status, 429);
  assert.ok(Number(throttled.headers.get("retry-after")) > 0);
  assert.ok(!calls.includes("paced-other"));

  // A real upstream 429 pauses the provider for both processes.
  await sleep(1100);
  const upstreamLimit = await search(ports[0], cookie, "force429");
  assert.equal(upstreamLimit.status, 429);
  assert.ok(Number(upstreamLimit.headers.get("retry-after")) > 0);
  const afterLimit = await search(ports[1], cookie, "blocked-other");
  assert.equal(afterLimit.status, 429);
  assert.ok(!calls.includes("blocked-other"), "Backoff must be shared");
  await sleep(4200);
  const recovered = await search(ports[1], cookie, "recovered");
  assert.equal(recovered.status, 200, "Provider must recover after Retry-After");

  await sleep(1100);
  const fresh = await search(ports[0], cookie, "stale-test");
  assert.equal(fresh.status, 200);
  assert.equal(fresh.headers.get("x-prefill-catalog-cache"), "miss");
  // Age just this response. Its payload remains valid until stale_until.
  driveSql("UPDATE book_discovery_cache SET fresh_until = clock_timestamp() - interval '1 second', " +
    "stale_until = clock_timestamp() + interval '1 hour' " +
    "WHERE payload IS NOT NULL AND convert_from(payload, 'UTF8') LIKE '%stale-test%';");
  failStale = true;
  await sleep(1100);
  const stale = await search(ports[1], cookie, "stale-test");
  assert.equal(stale.status, 200);
  assert.equal(stale.headers.get("x-prefill-catalog-cache"), "stale");
  assert.equal(calls.filter((q) => q === "stale-test").length, 2, "Expired data triggers one refresh");
  const staleOther = await search(ports[0], cookie, "stale-test");
  assert.equal(staleOther.status, 200);
  assert.equal(staleOther.headers.get("x-prefill-catalog-cache"), "stale");
  driveSql("UPDATE book_discovery_cache SET stale_until = clock_timestamp() - interval '1 second' " +
    "WHERE payload IS NOT NULL AND convert_from(payload, 'UTF8') LIKE '%stale-test%';");
  const expired = await search(ports[0], cookie, "stale-test");
  assert.notEqual(expired.status, 200, "Expired stale content must not be served");
  console.log("Passed: auth, two-instance coalescing, restart, user limit, pacing, 429 backoff, recovery, TTL and stale");
} finally {
  await Promise.all([...children].map(stop));
  await close(mock);
  if (created) sql("BEGIN;\n" + schemas.map((s) => "DROP SCHEMA " + s + " CASCADE;").join("\n") + "\nCOMMIT;");
  await rm(dir, { recursive: true, force: true });
}
