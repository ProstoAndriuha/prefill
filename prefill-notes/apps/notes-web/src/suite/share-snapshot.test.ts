import { test } from "node:test";
import assert from "node:assert/strict";
import { publishShareSnapshot, type ShareRevision } from "./share-snapshot.ts";

type FakeShare = ShareRevision & { ciphertext: string };

function createFakeShareServer(initial: FakeShare) {
  let current: FakeShare = { ...initial };
  return {
    get: (): FakeShare => ({ ...current }),
    update: async (_id: string, body: { ciphertext: string; expected_revision: number }): Promise<FakeShare> => {
      if (body.expected_revision !== current.revision) {
        throw Object.assign(new Error("share_conflict"), { status: 409, code: "share_conflict" });
      }
      current = {
        ...current,
        ciphertext: body.ciphertext,
        revision: current.revision + 1,
      };
      return { ...current };
    },
  };
}

test("two concurrent snapshot updates from the same revision: newer wins and stale older update is rejected", async () => {
  const server = createFakeShareServer({ id: "s1", owner_key: "k", token: "tok", revision: 1, ciphertext: "ct-v1" });
  const editorA = server.get();
  const editorB = server.get();

  let releaseA!: () => void;
  const aDelayed = new Promise<void>((resolve) => {
    releaseA = resolve;
  });

  // Editor A starts first from revision 1, but its network request is delayed.
  const reqA = publishShareSnapshot({
    share: editorA,
    encryptSnapshot: async () => "ct-older-A",
    updateShare: async (id, body) => {
      await aDelayed;
      return server.update(id, body);
    },
  });

  // Editor B publishes from revision 1 first and succeeds (revision 1 -> 2).
  const resB = await publishShareSnapshot({
    share: editorB,
    encryptSnapshot: async () => "ct-newer-B",
    updateShare: server.update,
  });
  assert.equal(resB.ok, true);
  if (resB.ok) assert.equal(resB.share.revision, 2);

  // Now Editor A's older request finishes: it must be rejected with conflict and leave B's snapshot intact.
  releaseA();
  const resA = await reqA;
  assert.equal(resA.ok, false);
  if (!resA.ok) assert.equal(resA.conflict, true);
  assert.equal(server.get().ciphertext, "ct-newer-B");
  assert.equal(server.get().revision, 2);
  assert.equal(server.get().token, "tok");
});

test("retry after refresh succeeds cleanly against the latest revision", async () => {
  const server = createFakeShareServer({ id: "s1", owner_key: "k", token: "tok", revision: 1, ciphertext: "ct-v1" });
  const stale = server.get();

  // Another editor advances revision to 2.
  const first = await publishShareSnapshot({
    share: server.get(),
    encryptSnapshot: async () => "ct-v2",
    updateShare: server.update,
  });
  assert.equal(first.ok, true);

  // Stale editor fails with conflict.
  const failed = await publishShareSnapshot({
    share: stale,
    encryptSnapshot: async () => "ct-stale",
    updateShare: server.update,
  });
  assert.equal(failed.ok, false);
  if (!failed.ok) assert.equal(failed.conflict, true);

  // After refreshing share state to revision 2, deliberately republishing succeeds (revision 2 -> 3).
  const refreshed = server.get();
  const retried = await publishShareSnapshot({
    share: refreshed,
    encryptSnapshot: async () => "ct-v3",
    updateShare: server.update,
  });
  assert.equal(retried.ok, true);
  if (retried.ok) {
    assert.equal(retried.share.revision, 3);
    assert.equal(retried.share.ciphertext, "ct-v3");
  }
});

test("ordinary sequential snapshot updates advance revision cleanly", async () => {
  const server = createFakeShareServer({ id: "s1", owner_key: "k", token: "tok", revision: 1, ciphertext: "ct-v1" });
  const r1 = await publishShareSnapshot({
    share: server.get(),
    encryptSnapshot: async () => "ct-v2",
    updateShare: server.update,
  });
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  assert.equal(r1.share.revision, 2);

  const r2 = await publishShareSnapshot({
    share: r1.share,
    encryptSnapshot: async () => "ct-v3",
    updateShare: server.update,
  });
  assert.equal(r2.ok, true);
  if (!r2.ok) return;
  assert.equal(r2.share.revision, 3);
  assert.equal(server.get().ciphertext, "ct-v3");
});
