import type { Entry } from "./types.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, dayKey, daysBetween, dueLabel, timeLabel } from "./dates.ts";
import { parseQuick, cleanTag } from "./quick.ts";

import { adoptSections, byList, bySection, counts, inList, logbook, minutesLeft, moveSubtask, orderBetween, retag, sectionOf, today, upcoming, viewFromPath, viewPath, withTag } from "./views.ts";
import { newTask, normalize, type Task } from "./types.ts";
import { DAY, task, at } from "./modelTestFixtures.ts";

test("days", () => {
  assert.equal(addDays(DAY, 1), "2026-12-12");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
  assert.equal(daysBetween(DAY, "2026-12-18"), 7);
  assert.equal(dayKey(new Date(2026, 0, 5)), "2026-01-05");
});

test("due labels read like the design", () => {
  assert.equal(dueLabel(DAY, DAY), "Today");
  assert.equal(dueLabel("2026-12-12", DAY), "Tomorrow");
  assert.equal(dueLabel("2026-12-09", DAY), "Wed");
  assert.equal(dueLabel("2026-12-15", DAY), "Tue");
  assert.equal(dueLabel("2026-12-30", DAY), "Dec 30");
  assert.equal(dueLabel("2027-01-04", DAY), "Jan 4 2027");
});

test("times", () => {
  assert.equal(timeLabel("18:00", false), "6 PM");
  assert.equal(timeLabel("11:30", false), "11:30 AM");
  assert.equal(timeLabel("00:15", false), "12:15 AM");
  assert.equal(timeLabel("09:05", true), "09:05");
});

test("quick add pulls out tags", () => {
  assert.deepEqual(parseQuick("Ship the reminders worker #backend"), { title: "Ship the reminders worker", tags: ["backend"] });
  assert.deepEqual(parseQuick("#errand Pay the #Errand bill #deep-work"), { title: "Pay the bill", tags: ["errand", "deep-work"] });
  assert.deepEqual(parseQuick("Fix issue #"), { title: "Fix issue #", tags: [] });
  assert.equal(parseQuick("C# notes").title, "C# notes");
  assert.equal(cleanTag(" #Deep Work! "), "deep-work");
});

test("today: overdue, due today, done earlier and the meter", () => {
  const late = task({ due: "2026-12-09" });
  const due = task({ due: DAY });
  const timed = task({ due: DAY, time: "09:00" });
  const doneNow = task({ due: DAY, done: at(DAY) });
  const doneEarlier = task({ due: DAY, done: at(DAY, 8) });
  const doneUndated = task({ done: at(DAY) });
  const doneYesterday = task({ due: "2026-12-10", done: at("2026-12-10") });
  const tomorrow = task({ due: "2026-12-12" });
  const v = today([late, due, timed, doneNow, doneEarlier, doneUndated, doneYesterday, tomorrow], DAY, new Set([doneNow.id]));
  assert.deepEqual(v.overdue.map((t) => t.id), [late.id]);
  assert.deepEqual(v.due.map((t) => t.id), [timed.id, due.id, doneNow.id]);
  assert.deepEqual(v.doneEarlier.map((t) => t.id).sort(), [doneEarlier.id, doneUndated.id].sort());
  // Due today (4) plus the undated task finished today; the overdue one is still open.
  assert.equal(v.total, 5);
  assert.equal(v.finished, 3);
});

test("lists keep manual order and put finished tasks apart", () => {
  const a = task({ list: "L" });
  const b = task({ list: "L", done: at(DAY) });
  const c = task({ list: "L" });
  const other = task({ list: "M" });
  const v = inList([c, a, b, other], "L");
  assert.deepEqual(v.open.map((t) => t.id), [a.id, c.id]);
  assert.deepEqual(v.done.map((t) => t.id), [b.id]);
});

test("completed tasks stay visible in place for the chosen window", () => {
  const todayTask = task({ list: "L", due: DAY, done: at(DAY) });
  const yesterday = task({ list: "L", done: at("2026-12-10") });
  const lastWeek = task({ list: "L", done: at("2026-12-02") });
  const tasks = [todayTask, yesterday, lastWeek];
  const hidden = inList(tasks, "L", new Set(), DAY, "hidden");
  assert.deepEqual(hidden.open, []);
  assert.equal(hidden.done.length, 3);
  const day = inList(tasks, "L", new Set(), DAY, "day");
  assert.deepEqual(day.open.map((t) => t.id), [todayTask.id]);
  const week = inList(tasks, "L", new Set(), DAY, "week");
  assert.deepEqual(week.open.map((t) => t.id), [todayTask.id, yesterday.id]);
  const always = inList(tasks, "L", new Set(), DAY, "always");
  assert.deepEqual(always.open.map((t) => t.id), [todayTask.id, yesterday.id, lastWeek.id]);
  // Today keeps tasks completed today in place instead of collapsing them.
  const t = today([todayTask], DAY, new Set(), "day");
  assert.deepEqual(t.due.map((x) => x.id), [todayTask.id]);
  assert.deepEqual(t.doneEarlier, []);
});

test("overdue tasks stay in place with the celebration while completing", () => {
  const openLate = task({ due: "2026-12-09" });
  const justDone = task({ due: "2026-12-09", done: at(DAY) });
  const kept = today([openLate, justDone], DAY, new Set([justDone.id]), "day");
  assert.deepEqual(kept.overdue.map((t) => t.id), [openLate.id, justDone.id]);
  assert.deepEqual(kept.openOverdue, [openLate]);
  assert.equal(kept.doneEarlier.includes(justDone), false);
  // Hidden completed tasks still keep the just-ticked row during the Undo window.
  const undo = today([justDone], DAY, new Set([justDone.id]), "hidden");
  assert.deepEqual(undo.overdue.map((t) => t.id), [justDone.id]);
  assert.deepEqual(undo.openOverdue, []);
  const hidden = today([justDone], DAY, new Set(), "hidden");
  assert.deepEqual(hidden.overdue, []);
  assert.deepEqual(hidden.doneEarlier.map((t) => t.id), [justDone.id]);
  const olderDone = task({ due: "2026-12-03", done: at("2026-12-04") });
  const always = today([openLate, olderDone, task({ due: DAY })], DAY, new Set(), "always");
  assert.ok(always.overdue.includes(olderDone));
  assert.deepEqual(always.openOverdue, [openLate]);
});

test("old completed-task preference migrates to showCompleted", () => {
  const now = normalize({ type: "prefs", logbookAfter: "now" });
  assert.equal(now?.type === "prefs" && now.showCompleted, "hidden");
  const day = normalize({ type: "prefs", logbookAfter: "day" });
  assert.equal(day?.type === "prefs" && day.showCompleted, "day");
  const explicit = normalize({ type: "prefs", showCompleted: "always", logbookAfter: "now" });
  assert.equal(explicit?.type === "prefs" && explicit.showCompleted, "always");
});

test("sidebar counts", () => {
  const c = counts([task({}), task({ list: "L", tags: ["x"] }), task({ list: "L", due: "2026-12-01" }), task({ done: 1 })], DAY);
  assert.equal(c.inbox, 1);
  assert.equal(c.lists.get("L"), 2);
  assert.equal(c.today, 1);
  assert.equal(c.tags.get("x"), 1);
});

test("paths round-trip", () => {
  for (const v of [{ kind: "today" }, { kind: "inbox" }, { kind: "list", id: "abc" }, { kind: "tag", name: "deep work" }] as const) {
    assert.deepEqual(viewFromPath(viewPath(v)), v);
  }
  assert.deepEqual(viewFromPath("/"), { kind: "today" });
});

test("records from other versions are filled in, junk is dropped", () => {
  const t = normalize({ type: "task", title: "x", priority: 7, future: true }) as Task & { future: boolean };
  assert.equal(t.priority, 0);
  assert.deepEqual(t.tags, []);
  assert.equal(t.future, true);
  assert.equal(normalize({ type: "task" }), null);
  assert.equal(normalize("nope"), null);
});

test("upcoming: the next two weeks by day, and how full each is", () => {
  const a = task({ due: "2026-12-12", time: "10:00" });
  const b = task({ due: "2026-12-12" });
  const c = task({ due: "2026-12-14" });
  const d = task({ due: "2026-12-14" });
  const e = task({ due: "2026-12-14" });
  const far = task({ due: "2027-02-01" });
  const doneTomorrow = task({ due: "2026-12-12", done: at(DAY) });
  const v = upcoming([a, b, c, d, e, far, doneTomorrow, task({ due: DAY })], DAY);
  assert.equal(v.load.length, 14);
  assert.equal(v.load[0].count, 2);
  assert.equal(v.total, 5);
  assert.equal(v.busiest, "2026-12-14");
  assert.equal(v.later, 1);
  assert.deepEqual(v.groups.map((g) => g.day), ["2026-12-12", "2026-12-14"]);
  assert.deepEqual(v.groups[0].tasks.map((t) => t.id), [a.id, b.id]);
});

test("logbook: days in a row, this week and the year", () => {
  const ts = [task({ done: at(DAY) }), task({ done: at("2026-12-10") }), task({ done: at("2026-12-09"), list: "L" }), task({ done: at("2026-12-07") }), task({ done: at("2025-12-31") })];
  const v = logbook(ts, DAY);
  assert.equal(v.streak, 3);
  assert.equal(v.thisWeek, 4); // Monday 7 Dec to Friday 11 Dec
  assert.equal(v.doneThisYear, 4);
  assert.equal(v.groups[0].day, DAY);
  assert.deepEqual(logbook(ts, DAY, "L").groups.map((g) => g.day), ["2026-12-09"]);
  // Nothing yet today: the streak still counts up to yesterday.
  assert.equal(logbook(ts.slice(1), DAY).streak, 2);
});

test("tags: several at once, by list, and renaming", () => {
  const a = task({ tags: ["backend", "deep-work"], list: "L1" });
  const b = task({ tags: ["backend"] });
  const c = task({ tags: ["deep-work"], list: "L2" });
  assert.deepEqual(withTag([a, b, c], ["backend", "deep-work"]).open.map((t) => t.id), [a.id]);
  assert.deepEqual(byList([a, b, c], ["L2", "L1"]).map((g) => g.list), ["", "L2", "L1"]);
  assert.deepEqual(retag([a, b, c], "backend", "deep-work"), [[a.id, ["deep-work"]], [b.id, ["deep-work"]]]);
  assert.deepEqual(retag([a], "backend", ""), [[a.id, ["deep-work"]]]);
});

test("sections, estimates and board order", () => {
  const sections = [{ id: "a", name: "Backlog" }, { id: "b", name: "Doing" }];
  const mk = (title: string, section: string | null, estimate: number | null, order: number): Entry<Task> => ({ id: title, version: 1, data: { ...newTask({ title, section, estimate }), order } });
  const tasks = [mk("x", null, 30, 1), mk("y", "b", 90, 2), mk("z", "gone", null, 3)];
  const groups = bySection(tasks, sections);
  assert.deepEqual(groups.map((g) => g.tasks.map((t) => t.id)), [["x", "z"], ["y"]]);
  assert.equal(minutesLeft(tasks), 120);
  assert.deepEqual(bySection(tasks, [])[0].tasks.length, 3);
  assert.equal(orderBetween(1, 2), 1.5);
  assert.ok(orderBetween(undefined, 5) < 5);
  assert.ok(orderBetween(5, undefined) > 5);
  assert.equal(normalize({ type: "task", title: "old" })!.type === "task" && (normalize({ type: "task", title: "old" }) as Task).estimate, null);
});

test("tasks from before files and places read with empty ones; old Notes links are dropped", () => {
  const t = normalize({ type: "task", title: "Old", links: [{ id: "p", title: "Page", where: "" }] }) as Task;
  assert.deepEqual([t.files, t.place, (t as { links?: unknown }).links], [[], null, undefined]);
  const n = newTask({ title: "New" });
  assert.deepEqual([n.files, n.place], [[], null]);
});

test("reusing a list maps sections by id first, then by an unambiguous name", () => {
  const dest = [{ id: "d-inbox", name: "Inbox" }, { id: "d-review", name: "Review" }];
  const source = [{ id: "d-review", name: "Review" }, { id: "s-inbox", name: "Inbox" }];
  const { sections, map } = adoptSections(source, dest, () => "new");
  assert.deepEqual(sections, dest);
  assert.equal(map.get("d-review"), "d-review");
  assert.equal(map.get("s-inbox"), "d-inbox");
});

test("a section the destination does not have is added instead of using the first column", () => {
  const dest = [{ id: "d-inbox", name: "Inbox" }, { id: "d-review", name: "Review" }];
  const { sections, map } = adoptSections([{ id: "s-done", name: "Done" }], dest, () => "new-done");
  assert.deepEqual(sections, [...dest, { id: "new-done", name: "Done" }]);
  const section = map.get("s-done");
  assert.equal(section, "new-done");
  assert.equal(sectionOf({ ...task({}).data, section }, sections), "new-done");
});

test("an ambiguous section name stays distinct instead of merging into one column", () => {
  const dest = [{ id: "d1", name: "Review" }, { id: "d2", name: "Review" }];
  const { sections, map } = adoptSections([{ id: "s1", name: "Review" }], dest, () => "new1");
  assert.equal(map.get("s1"), "new1");
  assert.equal(sections.length, 3);
});

test("duplicate source sections with one name each get their own section", () => {
  const dest = [{ id: "d1", name: "Review" }];
  let n = 0;
  const { sections, map } = adoptSections([{ id: "s1", name: "Review" }, { id: "s2", name: "Review" }], dest, () => `new${++n}`);
  assert.equal(map.get("s1"), "new1");
  assert.equal(map.get("s2"), "new2");
  assert.equal(sections.length, 3);
});

test("reordering subtasks preserves ids, titles, completion states and handles boundaries and duplicates", () => {
  const subs = [
    { id: "s1", title: "Step", done: true },
    { id: "s2", title: "Middle", done: false },
    { id: "s3", title: "Step", done: false },
  ];
  // Boundaries are no-ops returning the same reference.
  assert.equal(moveSubtask(subs, "s1", -1), subs);
  assert.equal(moveSubtask(subs, "s3", 1), subs);
  assert.equal(moveSubtask(subs, "missing", 1), subs);

  // Moving the second duplicate "Step" up by id keeps both items' ids and done states intact.
  const movedUp = moveSubtask(subs, "s3", -1);
  assert.deepEqual(movedUp, [
    { id: "s1", title: "Step", done: true },
    { id: "s3", title: "Step", done: false },
    { id: "s2", title: "Middle", done: false },
  ]);

  const toTop = moveSubtask(movedUp, "s3", -1);
  assert.deepEqual(toTop.map((s) => s.id), ["s3", "s1", "s2"]);

  const movedDown = moveSubtask(toTop, "s3", 1);
  assert.deepEqual(movedDown.map((s) => s.id), ["s1", "s3", "s2"]);

  // Persisted order survives task normalization (reopening / Focus mode).
  const saved = normalize({ ...task({ subtasks: toTop }).data }) as Task;
  assert.deepEqual(saved.subtasks, toTop);
});
