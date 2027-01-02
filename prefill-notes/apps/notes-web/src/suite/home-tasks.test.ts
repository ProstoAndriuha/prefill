import { successorId } from "../../../../../prefill-tasks/apps/tasks-web/src/tasks/recurrence.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { persistTaskToggle, type HomeTaskRec } from "./home-tasks.ts";

function routine(overrides: Partial<HomeTaskRec["data"]> = {}): HomeTaskRec {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    version: 3,
    data: {
      type: "task",
      title: "Journal",
      notes: "Evening reflection",
      list: "routines",
      due: "2026-12-23",
      time: "21:00",
      priority: 1,
      repeat: { every: 1, unit: "day" },
      remind: 0,
      tags: ["daily"],
      subtasks: [{ id: "s1", title: "Write 3 lines", done: true }],
      estimate: 10,
      section: null,
      files: [{ id: "f1", name: "prompt.txt", size: 12, added: 100, mime: "text/plain" }],
      place: null,
      done: null,
      order: 42,
      created: 1000,
      updated: 2000,
      ...overrides,
    },
  };
}

test("completing a repeating task from Home saves the next occurrence first and strips repeat/files from the finished entry", async () => {
  const calls: { id: string; source: string; version: number; data: Record<string, unknown> }[] = [];
  const task = routine();
  const nowMs = 1766510000000;

  const result = await persistTaskToggle(
    task,
    async (item) => {
      calls.push(item);
      return { version: item.version + 1 };
    },
    nowMs,
    "2026-12-23",
  );

  assert.equal(calls.length, 2);
  const expectedId = await successorId(task.id, task.data.repeatGeneration);
  assert.match(expectedId, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  // First write creates the next occurrence.
  assert.equal(calls[0].id, expectedId);
  assert.equal(calls[0].source, "tasks");
  assert.equal(calls[0].version, 0);
  assert.equal(calls[0].data.due, "2026-12-24");
  assert.equal(calls[0].data.done, null);
  assert.deepEqual(calls[0].data.repeat, { every: 1, unit: "day" });
  assert.deepEqual(calls[0].data.subtasks, [{ id: "s1", title: "Write 3 lines", done: false }]);
  assert.equal((calls[0].data.files as unknown[]).length, 1);

  // Second write marks the original done without repeat or files.
  assert.equal(calls[1].id, task.id);
  assert.equal(calls[1].version, 3);
  assert.equal(calls[1].data.done, nowMs);
  assert.equal(calls[1].data.repeat, null);
  assert.deepEqual(calls[1].data.files, []);

  assert.equal(result.created?.id, expectedId);
  assert.equal(result.created?.version, 1);
  assert.equal(result.updated.version, 4);
  assert.equal(result.updated.data.done, nowMs);
});

test("retrying after the successor saved and the original write failed does not create a duplicate", async () => {
  const savedIds = new Set<string>();
  const task = routine();
  let failOriginal = true;

  const writeRecord = async (item: { id: string; source: "tasks"; version: number; data: Record<string, unknown> }) => {
    if (item.version === 0) {
      if (savedIds.has(item.id)) {
        const err = Object.assign(new Error("version_conflict"), { code: "version_conflict", status: 409 });
        throw err;
      }
      savedIds.add(item.id);
      return { version: 1 };
    }
    if (failOriginal) {
      failOriginal = false;
      throw new Error("network");
    }
    return { version: item.version + 1 };
  };

  await assert.rejects(() => persistTaskToggle(task, writeRecord, 1000, "2026-12-23"), /network/);
  assert.equal(savedIds.size, 1);

  // Retry succeeds cleanly despite version_conflict on the already-created successor.
  const retry = await persistTaskToggle({ ...task, version: task.version + 1 }, writeRecord, 2000, "2026-12-23");
  assert.equal(savedIds.size, 1);
  assert.equal(retry.updated.version, 5);
  assert.equal(retry.updated.data.done, 2000);
  assert.equal(retry.updated.data.repeat, null);
  assert.equal(retry.created?.id, await successorId(task.id, task.data.repeatGeneration));
});

test("a failed successor write leaves the original task untouched", async () => {
  const calls: string[] = [];
  const task = routine();

  await assert.rejects(
    () =>
      persistTaskToggle(
        task,
        async (item) => {
          calls.push(item.id);
          throw new Error("offline");
        },
        1000,
        "2026-12-23",
      ),
    /offline/,
  );

  assert.deepEqual(calls, [await successorId(task.id, task.data.repeatGeneration)]);
});

test("non-repeating tasks and tasks past their until date only update the original record", async () => {
  const calls: string[] = [];
  const oneOff = routine({ repeat: null });
  const ended = routine({ repeat: { every: 1, unit: "day", until: "2026-12-23" } });

  const r1 = await persistTaskToggle(
    oneOff,
    async (item) => {
      calls.push(item.id);
      return { version: item.version + 1 };
    },
    1000,
    "2026-12-23",
  );
  const r2 = await persistTaskToggle(
    ended,
    async (item) => {
      calls.push(item.id);
      return { version: item.version + 1 };
    },
    1000,
    "2026-12-23",
  );

  assert.equal(r1.created, null);
  assert.equal(r2.created, null);
  assert.deepEqual(calls, [oneOff.id, ended.id]);
});
