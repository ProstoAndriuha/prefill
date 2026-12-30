import test from "node:test";
import assert from "node:assert/strict";
import { mergeCachedRecords } from "../src/record-cache.ts";
import { shouldEnableStylesheet } from "../src/product.ts";
import { clearAllCaches, consumeInMemoryHandoff, getSharedMe, onClearCaches, setSharedMe } from "../src/spa.ts";

test("mergeCachedRecords merges only ciphertext fields, honours versions, and drops deleted records", () => {
  const initial = [
    { id: "a", version: 2, seq: 10, deleted: false, ciphertext: "ct-a-v2" },
    { id: "b", version: 1, seq: 11, deleted: false, ciphertext: "ct-b-v1" },
  ];
  const merged = mergeCachedRecords(initial, [
    // Stale version should be ignored
    { id: "a", version: 1, seq: 9, deleted: false, ciphertext: "ct-a-v1" },
    // Deleted record should be removed
    { id: "b", version: 2, seq: 12, deleted: true, ciphertext: "" },
    // New record should be added
    { id: "c", version: 1, seq: 13, deleted: false, ciphertext: "ct-c-v1" },
  ]);

  assert.equal(merged.length, 2);
  const byId = new Map(merged.map((r) => [r.id, r]));
  assert.deepEqual(byId.get("a"), { id: "a", version: 2, seq: 10, deleted: false, ciphertext: "ct-a-v2" });
  assert.deepEqual(byId.get("c"), { id: "c", version: 1, seq: 13, deleted: false, ciphertext: "ct-c-v1" });
  assert.equal(byId.has("b"), false);
});

test("clearAllCaches wipes shared session and invokes registered store clear listeners", () => {
  let cleared = 0;
  const unsub = onClearCaches(() => {
    cleared++;
  });
  const me = {
    user: { id: "u1", email: "a@b.c", email_verified: true, recovery_key_set: true },
    plan: { id: "free", name: "Free", storage_limit_bytes: 1000, storage_used_bytes: 0 },
    kdf: { salt: "s", opslimit: 3, memlimit_kib: 65536 },
    keys: { wrapped_account_key: "w", public_key: "p", wrapped_private_key: "wp" },
  };
  setSharedMe(me);
  assert.equal(getSharedMe()?.user.id, "u1");
  // Switching to a different user clears previous caches
  setSharedMe({ ...me, user: { ...me.user, id: "u2" } });
  assert.equal(cleared, 1);
  assert.equal(getSharedMe()?.user.id, "u2");

  clearAllCaches(false);
  assert.equal(getSharedMe(), null);
  assert.equal(cleared, 2);
  assert.equal(consumeInMemoryHandoff("notes"), null);
  unsub();
});

test("shouldEnableStylesheet isolates product-specific CSS across SPA switches", () => {
  assert.equal(shouldEnableStylesheet("/notes/assets/journal-C85bwl1w.css", "journal"), true);
  assert.equal(shouldEnableStylesheet("/notes/assets/tasks-BICes20d.css", "journal"), false);
  assert.equal(shouldEnableStylesheet("/notes/assets/Product-DPYASCC-.css", "journal"), false);
  assert.equal(shouldEnableStylesheet("/notes/assets/Suite-C4LrHp04.css", "journal"), false);
  assert.equal(shouldEnableStylesheet("/notes/assets/AppRail-DS72_htr.css", "journal"), true);

  assert.equal(shouldEnableStylesheet("/notes/assets/tasks-BICes20d.css", "tasks"), true);
  assert.equal(shouldEnableStylesheet("/notes/assets/journal-C85bwl1w.css", "tasks"), false);
  assert.equal(shouldEnableStylesheet("/notes/assets/Product-DPYASCC-.css", "notes"), true);
  assert.equal(shouldEnableStylesheet("/notes/assets/tasks-BICes20d.css", "notes"), false);
});
