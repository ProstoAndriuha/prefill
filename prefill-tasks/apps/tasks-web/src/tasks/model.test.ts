// The task model's pure parts, run with Node's test runner: `pnpm --filter @prefill/tasks-web test`.
import { diff, needsReminderRefresh, syncReminders, wanted } from "./remindPlan.ts";
import { followingDue, nextDue, parseWhen, remindAt, repeatLabel } from "./when.ts";
import { ensureSuccessor, successorId, nextOccurrence, reopenOccurrence } from "./recurrence.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, dayKey, daysBetween, dueLabel, parseDay, timeLabel } from "./dates.ts";
import { parseQuick, cleanTag } from "./quick.ts";
import { parseEstimate, parseSentence, tokenKey } from "./sentence.ts";
import { adoptSections, byList, bySection, counts, inList, logbook, minutesLeft, moveSubtask, orderBetween, retag, sectionOf, today, upcoming, viewFromPath, viewPath, withTag } from "./views.ts";
import { newTask, normalize, type Entry, type Task } from "./types.ts";

const DAY = "2026-12-11"; // a Friday
let n = 0;
const task = (fields: Partial<Task>): Entry<Task> => ({ id: `t${++n}`, version: 1, data: newTask({ title: `task ${n}`, ...fields, order: n }) });
const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00`).getTime();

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

test("typed dates: days, dates and times", () => {
  // DAY is Friday 11 December 2026.
  assert.deepEqual(parseWhen("fri 6pm", DAY), { due: "2026-12-18", time: "18:00" });
  assert.deepEqual(parseWhen("today", DAY), { due: DAY, time: null });
  assert.deepEqual(parseWhen("tomorrow at 9:30", DAY), { due: "2026-12-12", time: "09:30" });
  assert.deepEqual(parseWhen("mon", DAY), { due: "2026-12-14", time: null });
  assert.deepEqual(parseWhen("next week", DAY), { due: "2026-12-14", time: null });
  // "next <weekday>" is that day in next week. On Tuesday 15 December 2026 the coming Monday is the 21st.
  assert.deepEqual(parseWhen("monday", "2026-12-15"), { due: "2026-12-21", time: null });
  assert.deepEqual(parseWhen("next monday", "2026-12-15"), { due: "2026-12-21", time: null });
  assert.deepEqual(parseWhen("next friday", "2026-12-15"), { due: "2026-12-25", time: null });
  assert.deepEqual(parseWhen("next friday", "2026-12-19"), { due: "2026-12-25", time: null });
  assert.deepEqual(parseWhen("next monday", "2026-12-21"), { due: "2026-12-28", time: null });
  // Weekday variants: "this friday" is the coming Friday; "next week friday" / "friday next week" are next week's.
  assert.deepEqual(parseWhen("this friday", "2026-12-15"), { due: "2026-12-18", time: null });
  assert.deepEqual(parseWhen("next week friday", "2026-12-15"), { due: "2026-12-25", time: null });
  assert.deepEqual(parseWhen("next week on friday", "2026-12-15"), { due: "2026-12-25", time: null });
  assert.deepEqual(parseWhen("friday next week", "2026-12-15"), { due: "2026-12-25", time: null });
  assert.deepEqual(parseWhen("tomorrow night", "2026-12-15"), { due: "2026-12-16", time: "20:00" });
  assert.deepEqual(parseWhen("in 2w", "2026-12-15"), { due: "2026-12-29", time: null });
  assert.deepEqual(parseWhen("in 3d", "2026-12-15"), { due: "2026-12-18", time: null });
  assert.deepEqual(parseWhen("before friday", "2026-12-15"), { due: "2026-12-18", time: null });
  assert.deepEqual(parseWhen("dec 18", DAY), { due: "2026-12-18", time: null });
  assert.deepEqual(parseWhen("3 jan", DAY), { due: "2027-01-03", time: null });
  assert.deepEqual(parseWhen("in 2 weeks", DAY), { due: "2026-12-25", time: null });
  assert.deepEqual(parseWhen("6 pm", DAY), { due: DAY, time: "18:00" });
  assert.deepEqual(parseWhen("18:00", DAY), { due: DAY, time: "18:00" });
  assert.equal(parseWhen("fri with Sam", DAY), null);
  assert.equal(parseWhen("6", DAY), null);
  assert.equal(parseWhen("feb 30", DAY), null);
});

test("repeats: the next due day", () => {
  assert.equal(nextDue(DAY, { every: 1, unit: "day" }), "2026-12-12");
  assert.equal(nextDue(DAY, { every: 1, unit: "day", weekdays: true }), "2026-12-14");
  assert.equal(nextDue(DAY, { every: 2, unit: "week" }), "2026-12-25");
  assert.equal(nextDue("2027-01-31", { every: 1, unit: "month" }), "2027-02-28");
  assert.equal(nextDue("2028-02-29", { every: 1, unit: "year" }), "2029-02-28");
  assert.equal(repeatLabel({ every: 1, unit: "week" }, "2026-12-13"), "Weekly on Sunday");
});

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

test("tags: several at once, by list, and renaming", () => {
  const a = task({ tags: ["backend", "deep-work"], list: "L1" });
  const b = task({ tags: ["backend"] });
  const c = task({ tags: ["deep-work"], list: "L2" });
  assert.deepEqual(withTag([a, b, c], ["backend", "deep-work"]).open.map((t) => t.id), [a.id]);
  assert.deepEqual(byList([a, b, c], ["L2", "L1"]).map((g) => g.list), ["", "L2", "L1"]);
  assert.deepEqual(retag([a, b, c], "backend", "deep-work"), [[a.id, ["deep-work"]], [b.id, ["deep-work"]]]);
  assert.deepEqual(retag([a], "backend", ""), [[a.id, ["deep-work"]]]);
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

test("quick add reads a sentence", () => {
  const lists = [{ id: "l-home", name: "Home" }, { id: "l-side", name: "Side projects" }];
  const s = parseSentence("Water the balcony plants every sat 8am 10m #errand /home", DAY, lists);
  assert.equal(s.title, "Water the balcony plants");
  assert.deepEqual(s.repeat, { every: 1, unit: "week" });
  assert.equal(parseDay(s.due!).getDay(), 6);
  assert.equal(s.time, "08:00");
  assert.equal(s.estimate, 10);
  assert.deepEqual(s.tags, ["errand"]);
  assert.equal(s.list, "l-home");
  assert.deepEqual(s.tokens.map((t) => t.kind), ["repeat", "time", "estimate", "tag", "list"]);

  const t = parseSentence("Call Tom tomorrow at 3pm !2 1h30m /side projects", DAY, lists);
  assert.equal(t.title, "Call Tom");
  assert.equal(t.due, addDays(DAY, 1));
  assert.equal(t.time, "15:00");
  assert.equal(t.priority, 2);
  assert.equal(t.estimate, 90);
  assert.equal(t.list, "l-side");

  const plain = parseSentence("Buy 12 eggs and a sat nav", DAY, lists);
  assert.equal(plain.title, "Buy 12 eggs and a nav");
  assert.equal(plain.due, addDays(DAY, 1)); // "sat" reads as Saturday...
  const back = parseSentence("Buy 12 eggs and a sat nav", DAY, lists, new Set([tokenKey(plain.tokens[0])]));
  assert.equal(back.due, null); // ...until Backspace turns it back into a word
  assert.equal(back.tokens.length, 0);
  assert.equal(back.title, "Buy 12 eggs and a sat nav");

  assert.equal(parseSentence("Pay rent every month", DAY, lists).repeat?.unit, "month");
  assert.equal(parseSentence("Standup every weekday 9:30", DAY, lists).repeat?.weekdays, true);
  assert.equal(parseSentence("Review dec 18", DAY, lists).due, "2026-12-18");
  assert.equal(parseSentence("Check backups in 3 days", DAY, lists).due, addDays(DAY, 3));
  assert.equal(parseSentence("Call mom next week friday", DAY, lists).title, "Call mom");
  assert.equal(parseSentence("Call mom next week friday", DAY, lists).due, "2026-12-18");
  assert.equal(parseSentence("Call mom friday next week", DAY, lists).title, "Call mom");
  assert.equal(parseSentence("Call mom friday next week", DAY, lists).due, "2026-12-18");
  assert.equal(parseSentence("Call mom this friday", DAY, lists).title, "Call mom");
  assert.equal(parseSentence("Renew passport before Friday", DAY, lists).title, "Renew passport");
  const night = parseSentence("Call mom tomorrow night", DAY, lists);
  assert.equal(night.title, "Call mom");
  assert.equal(night.time, "20:00");
  assert.equal(parseEstimate("1.5h"), 90);
  assert.equal(parseEstimate("h"), null);
});

test("priority reads as a number or a word", () => {
  for (const [word, n] of [["!low", 1], ["!medium", 2], ["!high", 3], ["!1", 1], ["!2", 2], ["!3", 3], ["!0", 0]] as const) {
    const s = parseSentence(`Submit proposal ${word}`, DAY, []);
    assert.equal(s.title, "Submit proposal");
    assert.equal(s.priority, n);
    assert.deepEqual(s.tokens.map((t) => [t.kind, t.text]), [["priority", word]]);
  }
  const s = parseSentence("Submit proposal tomorrow 3pm #work !high", DAY, []);
  assert.equal(s.title, "Submit proposal");
  assert.equal(s.priority, 3);
  assert.equal(s.time, "15:00");
  assert.deepEqual(s.tags, ["work"]);
  assert.equal(parseSentence("Submit proposal !HIGH", DAY, []).priority, 3);
  const kept = parseSentence("Submit proposal !higher", DAY, []);
  assert.equal(kept.priority, null);
  assert.equal(kept.title, "Submit proposal !higher");
  // A number wins over a later word, as the first priority token is the one kept.
  assert.equal(parseSentence("Submit proposal !2 !high", DAY, []).priority, 2);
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

test("recurring sentences align starts and preserve all requested days", () => {
  const read = (phrase: string) => parseSentence("Review " + phrase, "2026-12-13", []);
  const other = read("every other Monday");
  assert.equal(other.title, "Review");
  assert.equal(other.due, "2026-12-14");
  assert.equal(nextDue(other.due!, other.repeat!), "2026-12-28");
  const both = read("every Monday and Wednesday at 9am");
  assert.equal(both.title, "Review");
  assert.equal(both.time, "09:00");
  assert.equal(both.due, "2026-12-14");
  assert.equal(nextDue(both.due!, both.repeat!), "2026-12-16");
  assert.equal(nextDue("2026-12-16", { ...both.repeat!, every: 2 }), "2026-12-28");
  assert.equal(read("every weekday at 9am").due, "2026-12-14");
  assert.equal(read("every Friday starting next week").due, "2026-12-18");
  assert.equal(read("every Friday starting next week").title, "Review");
  assert.equal(read("on the 1st of every month").due, "2027-01-01");
  assert.equal(read("on the 1st of every month").title, "Review");
  const monthly = read("on the 31st of every month").repeat!;
  assert.equal(nextDue("2027-02-28", monthly), "2027-03-31");
  assert.equal(followingDue("2026-12-14", { ...both.repeat!, until: "2026-12-16" }), "2026-12-16");
  assert.equal(followingDue("2026-12-16", { ...both.repeat!, until: "2026-12-16" }), null);
});

test("explicit schedules win over adjectives and ignored phrases stay intact", () => {
  const read = parseSentence("Daily review every Friday", DAY, []);
  assert.equal(read.title,"Daily review");
  assert.equal(read.repeat?.unit,"week");
  for (const phrase of ["every Monday","every other Friday","tomorrow at 3pm","on the 1st of every month"]) {
    const title = "Check " + phrase;
    const parsed = parseSentence(title,DAY,[]);
    const literal = parseSentence(title,DAY,[],new Set([tokenKey(parsed.tokens[0])]));
    assert.equal(literal.title,title);
    assert.equal(literal.due,null);
    assert.equal(literal.repeat,null);
  }
});

test("manual dates and typed properties combine without losing the start", () => {
  const start = "2026-12-22";
  assert.equal(parseSentence("Draft at 9am",DAY,[],new Set(),start).due,start);
  const rule = parseSentence("Draft every 2 weeks on Monday and Wednesday",DAY,[],new Set(),start);
  assert.equal(rule.title,"Draft");
  assert.equal(rule.due,"2026-12-23");
  assert.equal(nextDue(rule.due!,rule.repeat!), "2027-01-04");
  assert.equal(repeatLabel(rule.repeat,rule.due),"Every 2 weeks · Mon, Wed");
  assert.equal(parseSentence("Rent every month on the 1st",DAY,[]).due,"2027-01-01");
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

test("Undo takes the repeat and files back only from the untouched next occurrence", () => {
  const repeat = { every: 1, unit: "month" } as const;
  const files = [{ id: "f1", name: "a.txt", size: 4, added: 1, mime: "text/plain" }];
  const copy = nextOccurrence(newTask({ title: "Rent", due: "2027-01-31", repeat, files }));
  assert.ok(copy);
  const made = { copy, repeat };
  assert.deepEqual(reopenOccurrence(made, copy), { done: null, repeat, files });

  // Edits can share the original timestamp. Reopen just the old task, as after a reload.
  for (const change of [
    { notes: "Keep this" },
    { subtasks: [{ id: "s1", title: "Pay", done: true }] },
    { due: "2027-03-01" },
    { files: [] },
    { done: 1, repeat: null },
  ]) {
    assert.deepEqual(reopenOccurrence(made, { ...copy, ...change }), { done: null });
  }
  assert.deepEqual(reopenOccurrence(made, undefined), { done: null });
  assert.deepEqual(reopenOccurrence(undefined, copy), { done: null });
});

test("nextOccurrence builds the following task, pins monthDay, resets subtasks and respects until", () => {
  const daily = newTask({
    title: "Journal",
    due: "2026-12-23",
    repeat: { every: 1, unit: "day" },
    subtasks: [{ id: "s1", title: "Step", done: true }],
    files: [{ id: "f1", name: "a.txt", size: 4, added: 1, mime: "text/plain" }],
  });
  const nextDaily = nextOccurrence(daily, "2026-12-23");
  assert.ok(nextDaily);
  assert.equal(nextDaily.due, "2026-12-24");
  assert.equal(nextDaily.done, null);
  assert.deepEqual(nextDaily.repeat, { every: 1, unit: "day" });
  assert.deepEqual(nextDaily.subtasks, [{ id: "s1", title: "Step", done: false }]);
  assert.equal(nextDaily.files.length, 1);

  const monthly = newTask({ title: "Rent", due: "2027-01-31", repeat: { every: 1, unit: "month" } });
  const feb = nextOccurrence(monthly, "2027-01-31");
  assert.ok(feb);
  assert.equal(feb.due, "2027-02-28");
  assert.equal(feb.repeat?.monthDay, 31);
  const mar = nextOccurrence(feb, "2027-02-28");
  assert.equal(mar?.due, "2027-03-31");

  const undated = newTask({ title: "Water plants", due: null, repeat: { every: 2, unit: "day" } });
  assert.equal(nextOccurrence(undated, "2026-12-23")?.due, "2026-12-25");

  assert.equal(nextOccurrence({ ...daily, done: 12345 }, "2026-12-23"), null);
  assert.equal(nextOccurrence({ ...daily, repeat: null }, "2026-12-23"), null);
  assert.equal(nextOccurrence({ ...daily, repeat: { every: 1, unit: "day", until: "2026-12-23" } }, "2026-12-23"), null);
});

test("retry after a lost response and concurrent completions preserve a single edited successor", async () => {
  const records = new Map<string, string>();
  const create = async (id: string) => {
    if (records.has(id)) throw Object.assign(new Error("conflict"), { code: "version_conflict" });
    records.set(id, "original");
    throw new Error("response lost");
  };
  await assert.rejects(ensureSuccessor("parent", undefined, create), /response lost/);
  const id = await successorId("parent");
  assert.equal(records.get(id), "original");
  records.set(id, "edited elsewhere");
  const retries = await Promise.all([undefined, 0, 0].map(g => ensureSuccessor("parent", g, create)));
  assert.ok(retries.every(r => r.id === id && r.saved === null));
  assert.deepEqual([...records], [[id, "edited elsewhere"]]);
});

test("independent routines and re-completion after Undo use separate successor IDs", async () => {
  const first = await successorId("parent");
  assert.notEqual(first, await successorId("other"));
  assert.notEqual(first, await successorId("parent", 1));
  const saved = await ensureSuccessor("parent", 1, async () => ({ version: 1 }));
  assert.equal(saved.saved?.version, 1);
  assert.equal(saved.id, await successorId("parent", 1));
});
