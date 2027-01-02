import { followingDue, nextDue, parseWhen, repeatLabel } from "./when.ts";
import { ensureSuccessor, successorId, nextOccurrence, reopenOccurrence } from "./recurrence.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, parseDay } from "./dates.ts";

import { parseEstimate, parseSentence, tokenKey } from "./sentence.ts";

import { newTask } from "./types.ts";
import { DAY } from "./modelTestFixtures.ts";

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
