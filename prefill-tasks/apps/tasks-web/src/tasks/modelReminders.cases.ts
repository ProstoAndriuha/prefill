import { diff, needsReminderRefresh, syncReminders, wanted } from "./remindPlan.ts";
import { remindAt } from "./when.ts";

import { test } from "node:test";
import assert from "node:assert/strict";

import { DAY, task } from "./modelTestFixtures.ts";

test("reminders: only open, saved tasks with a time ahead go to the server", () => {
  const now = new Date(2026, 11, 11, 8, 0).getTime();
  const a = { ...task({ due: DAY, time: "10:00", remind: 0 }), version: 1 };
  const b = { ...task({ due: DAY, remind: 30 }), version: 1 }; // no time: 9:00, minus 30 min
  const done = { ...task({ due: DAY, time: "10:00", remind: 0, done: now }), version: 1 };
  const unsaved = { ...task({ due: DAY, time: "10:00", remind: 0 }), version: 0 };
  const past = { ...task({ due: "2026-12-10", time: "10:00", remind: 0 }), version: 1 };
  const w = wanted([a, b, done, unsaved, past], now);
  assert.deepEqual([...w.keys()], [a.id, b.id]);
  assert.equal(w.get(b.id), new Date(2026, 11, 11, 8, 30).getTime());
  const d = diff(new Map([[a.id, 1], ["gone", 5]]), w);
  assert.deepEqual(d.set.map(([id]) => id), [a.id, b.id]);
  assert.deepEqual(d.clear, ["gone"]);
});

test("reminder times: date-only time and quiet hours", () => {
  const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`).getTime();
  assert.equal(remindAt(DAY, null, 0), at(DAY, 9));
  assert.equal(remindAt(DAY, null, 0, { dateOnlyTime: "08:00" }), at(DAY, 8));
  assert.equal(remindAt(DAY, null, 0, { dateOnlyTime: null }), null);
  const quiet = { on: true, from: "23:00", to: "07:00" };
  assert.equal(remindAt(DAY, "23:30", 0, { quiet }), at("2026-12-12", 7));
  assert.equal(remindAt(DAY, "06:00", 0, { quiet }), at(DAY, 7));
  assert.equal(remindAt(DAY, "18:00", 0, { quiet }), at(DAY, 18));
  assert.equal(remindAt(DAY, "13:30", 30, { quiet: { on: true, from: "12:00", to: "14:00" } }), at(DAY, 14));
});

test("reminder sync clears before setting so swaps at capacity succeed and cancellations are never blocked", async () => {
  // 1. Swap at capacity (limit = 2): clearing r1 frees a slot before r3 is added.
  const active = new Map<string, number>([
    ["r1", 1000],
    ["r2", 2000],
  ]);
  const serverView = new Map(active);
  const calls: string[] = [];
  const swapRes = await syncReminders(
    serverView,
    new Map([
      ["r2", 2000],
      ["r3", 3000],
    ]),
    async (id, fireAt) => {
      calls.push(`${fireAt === null ? "clear" : "set"}:${id}`);
      if (fireAt === null) {
        active.delete(id);
      } else {
        if (!active.has(id) && active.size >= 2) throw { code: "too_many_reminders", status: 422 };
        active.set(id, fireAt);
      }
    },
  );
  assert.deepEqual(calls, ["clear:r1", "set:r3"]);
  assert.deepEqual(swapRes, { capacityExceeded: false, retryableError: false });
  assert.deepEqual([...serverView.keys()], ["r2", "r3"]);

  // 2. Genuine capacity failure still processes unrelated cancellation and surfaces capacityExceeded without retry loop.
  const calls2: string[] = [];
  const server2 = new Map<string, number>([
    ["r1", 1000],
    ["r2", 2000],
  ]);
  const capRes = await syncReminders(
    server2,
    new Map([
      ["r2", 2000],
      ["r3", 3000],
      ["r4", 4000],
    ]),
    async (id, fireAt) => {
      calls2.push(`${fireAt === null ? "clear" : "set"}:${id}`);
      if (fireAt === null) return;
      if (id === "r4") throw { code: "too_many_reminders", status: 422 };
    },
  );
  assert.equal(calls2[0], "clear:r1");
  assert.equal(server2.has("r1"), false);
  assert.equal(server2.has("r3"), true);
  assert.equal(server2.has("r4"), false);
  assert.deepEqual(capRes, { capacityExceeded: true, retryableError: false });
});

test("snoozed reminder survives fresh sync at 9:05 for 10:00 delivery, and cancels or reschedules cleanly", async () => {
  const at9am = new Date(`${DAY}T09:00:00`).getTime();
  const at905 = new Date(`${DAY}T09:05:00`).getTime();
  const at10am = new Date(`${DAY}T10:00:00`).getTime();
  const at11am = new Date(`${DAY}T11:00:00`).getTime();

  const openTask = { ...task({ due: DAY, time: "09:00", remind: 0 }), version: 1 };

  // Server state after 9:00 AM delivery + snooze until 10:00 AM.
  const server = new Map([[openTask.id, { fireAt: at10am, snoozedFrom: at9am }]]);
  const calls: Array<[string, number | null]> = [];

  assert.equal(needsReminderRefresh(new Map([[openTask.id, at9am]]), at905), true);
  assert.equal(needsReminderRefresh(server, at905), false);

  // 1. Fresh sync at 9:05 AM (reload or another device): must NOT cancel or overwrite the 10:00 AM snooze.
  await syncReminders(server, wanted([openTask], at905, {}, server), async (id, fireAt) => {
    calls.push([id, fireAt]);
  });
  assert.deepEqual(calls, []);
  assert.deepEqual(server.get(openTask.id), { fireAt: at10am, snoozedFrom: at9am });

  // 2. Completing the task before 10:00 AM cancels the snoozed reminder.
  const completedTask = { ...openTask, data: { ...openTask.data, done: at905 } };
  const serverComplete = new Map([[openTask.id, { fireAt: at10am, snoozedFrom: at9am }]]);
  const completeCalls: Array<[string, number | null]> = [];
  await syncReminders(serverComplete, wanted([completedTask], at905, {}, serverComplete), async (id, fireAt) => {
    completeCalls.push([id, fireAt]);
  });
  assert.deepEqual(completeCalls, [[openTask.id, null]]);
  assert.equal(serverComplete.has(openTask.id), false);

  // 3. Deleting the task before 10:00 AM cancels the snoozed reminder.
  const serverDelete = new Map([[openTask.id, { fireAt: at10am, snoozedFrom: at9am }]]);
  const deleteCalls: Array<[string, number | null]> = [];
  await syncReminders(serverDelete, wanted([], at905, {}, serverDelete), async (id, fireAt) => {
    deleteCalls.push([id, fireAt]);
  });
  assert.deepEqual(deleteCalls, [[openTask.id, null]]);
  assert.equal(serverDelete.has(openTask.id), false);

  // 4. Explicitly rescheduling to 11:00 AM before 10:00 AM replaces the snooze without a second alert.
  const rescheduledTask = { ...openTask, data: { ...openTask.data, time: "11:00" } };
  const serverReschedule = new Map([[openTask.id, { fireAt: at10am, snoozedFrom: at9am }]]);
  const rescheduleCalls: Array<[string, number | null]> = [];
  await syncReminders(serverReschedule, wanted([rescheduledTask], at905, {}, serverReschedule), async (id, fireAt) => {
    rescheduleCalls.push([id, fireAt]);
  });
  assert.deepEqual(rescheduleCalls, [[openTask.id, at11am]]);
  assert.deepEqual(serverReschedule.get(openTask.id), { fireAt: at11am, snoozedFrom: null });
});
