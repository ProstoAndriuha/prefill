import assert from "node:assert/strict";
import { test } from "node:test";
import { countHint, deskHeading, fillPercent, isoWeek, lastWritten, localDay, pageDate, plateLine, usage, usedLine, yearDayA11y } from "./look.ts";

test("desk heading uses ISO weeks", () => {
  assert.deepEqual(deskHeading(new Date(2026, 11, 11)), { kicker: "Friday · week 50", title: "11 December" });
  assert.equal(isoWeek(new Date(2021, 0, 1)), 53); // Friday 1 Jan 2021 is in week 53 of 2020
  assert.equal(isoWeek(new Date(2024, 11, 30)), 1); // Monday 30 Dec 2024 is week 1 of 2025
});

test("local day is the calendar date, not UTC", () => {
  assert.equal(localDay(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});

test("last written reads the short way", () => {
  const today = new Date(2026, 11, 11, 15);
  assert.equal(lastWritten(null, today), "not started");
  assert.equal(lastWritten("2026-12-11", today), "today");
  assert.equal(lastWritten("2026-12-10", today), "yesterday");
  assert.equal(lastWritten("2026-12-07", today), "Mon");
  assert.equal(lastWritten("2026-11-30", today), "Nov 30");
  assert.equal(lastWritten("2025-11-30", today), "Nov 30, 2025");
});

test("usage counts each day once", () => {
  const pages = [
    { data: { journal: "a", day: "2026-12-01" } },
    { data: { journal: "a", day: "2026-12-01" } },
    { data: { journal: "a", day: "2026-12-09" } },
    { data: { journal: "b", day: "2026-12-10" } },
  ];
  assert.deepEqual(usage("a", pages), { used: 2, last: "2026-12-09" });
  assert.deepEqual(usage("c", pages), { used: 0, last: null });
});

test("plate line and fill", () => {
  assert.equal(plateLine({ volume: 2, size: "a5", paper: "lined", pages: 192 }), "Vol. 2 · A5 · lined");
  assert.equal(plateLine({ volume: 1, size: "square", paper: "dots", pages: 0 }), "Square · Endless");
  assert.equal(usedLine(86, 192), "86 of 192 pages");
  assert.equal(usedLine(1, 0), "1 page");
  assert.equal(fillPercent(300, 240), 100);
  assert.equal(fillPercent(48, 192), 25);
  assert.match(countHint(192), /About 6 months/);
});

test("page days put today last only when it can be written", async () => {
  const { pageDays, pageDate, wordCount, promptFor } = await import("./look.ts");
  assert.deepEqual(pageDays(["2026-12-10", "2026-12-01"], "2026-12-11", true), ["2026-12-01", "2026-12-10", "2026-12-11"]);
  assert.deepEqual(pageDays(["2026-12-11"], "2026-12-11", true), ["2026-12-11"]);
  assert.deepEqual(pageDays(["2026-12-10"], "2026-12-11", false), ["2026-12-10"]);
  assert.equal(pageDate("2026-12-11"), "Fri 11 Dec");
  assert.equal(wordCount("  the first   frost\non the car "), 6);
  assert.equal(wordCount(" \n "), 0);
  assert.equal(promptFor("2026-12-11"), promptFor("2026-12-11"));
});

import { currentRun, firstLine, longestRun, matches, monthGrid, onThisDay, parseDay, searchTerms, snippet } from "./look.ts";

test("month grid starts on Monday and shows six weeks", () => {
  const g = monthGrid(new Date(2026, 11, 1));
  assert.equal(g.length, 42);
  assert.equal(g[0], "2026-11-30"); // 1 Dec 2026 is a Tuesday
  assert.equal(g[1], "2026-12-01");
  const sun = monthGrid(new Date(2026, 11, 1), "sunday");
  assert.equal(sun[0], "2026-11-29");
  assert.equal(sun[2], "2026-12-01");
  assert.equal(monthGrid(new Date(2026, 10, 1), "sunday")[0], "2026-11-01"); // 1 Nov 2026 is a Sunday
});

test("dates typed into search", () => {
  const fri = new Date(2026, 11, 11, 9); // Friday
  assert.equal(parseDay("today", fri), "2026-12-11");
  assert.equal(parseDay("yesterday", fri), "2026-12-10");
  assert.equal(parseDay("march 3", fri), "2026-03-03");
  assert.equal(parseDay("3 Mar", fri), "2026-03-03");
  assert.equal(parseDay("December 25", fri), "2025-12-25"); // not in the future
  assert.equal(parseDay("march 3, 2024", fri), "2024-03-03");
  assert.equal(parseDay("2025-02-29", fri), null);
  assert.equal(parseDay("last friday", fri), "2026-12-04");
  assert.equal(parseDay("friday", fri), "2026-12-11");
  assert.equal(parseDay("monday", fri), "2026-12-07");
  assert.equal(parseDay("frost", fri), null);
  assert.equal(parseDay("march 32", fri), null);
});

test("on this day looks at earlier years only", () => {
  const pages = [
    { data: { day: "2025-12-11", body: "new flat" } },
    { data: { day: "2024-12-11", body: "last draft" } },
    { data: { day: "2026-12-11", body: "today" } },
    { data: { day: "2025-12-10", body: "not it" } },
    { data: { day: "2023-12-11", body: "  " } },
  ];
  assert.deepEqual(onThisDay(pages, new Date(2026, 11, 11)).map((p) => p.data.day), ["2025-12-11", "2024-12-11"]);
});

test("runs of written days", () => {
  const days = ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-01", "2026-12-02"];
  assert.equal(currentRun(days, new Date(2026, 11, 11)), 3); // today not written yet: count to yesterday
  assert.equal(currentRun([...days, "2026-12-11"], new Date(2026, 11, 11)), 4);
  assert.equal(currentRun(days, new Date(2026, 11, 13)), 0);
  assert.equal(longestRun(days), 3);
  assert.equal(longestRun([]), 0);
});

test("search terms, matching and snippets", () => {
  const terms = searchTerms("  Frost  car ");
  assert.deepEqual(terms, ["frost", "car"]);
  assert.ok(matches("The first frost on the car", terms));
  assert.ok(!matches("The first frost", terms));
  const parts = snippet("The first frost on the car this morning.", ["frost"]);
  assert.deepEqual(parts.filter((p) => p.hit).map((p) => p.text), ["frost"]);
  assert.equal(parts.map((p) => p.text).join(""), "The first frost on the car this morning.");
  // Recent (no search terms) starts from the beginning instead of showing the end of the page.
  const recent = snippet("Walked home the long way through the park. Frost on every bench, and the low sun turned the river gold.", []);
  assert.ok(recent.map((p) => p.text).join("").startsWith("Walked home"));
  assert.ok(!recent.map((p) => p.text).join("").startsWith("…"));
  assert.equal(firstLine("one two three four five", 12), "one two…");
  assert.equal(firstLine("\nFirst line\nsecond"), "First line");
});

import { destinationError, entryText } from "./entries.ts";
import type { Entry, Journal, Page } from "./types.ts";

test("entry destinations protect existing writing and enforce real local days and volume limits", () => {
  const j = { id: "daily", data: { pages: 96 } } as Entry<Journal>;
  const today = "2026-03-01";
  const page = { id: "first", data: { day: today, journal: j.id } } as Entry<Page>;
  assert.match(destinationError(j, today, today, [page]), /already/);
  assert.equal(destinationError(j, today, today, [page], page.id), "");
  assert.match(destinationError(j, "2026-02-29", today, []), /previous/);
  assert.match(destinationError(j, "2026-03-02", today, []), /previous/);
  const full = Array.from({ length: 96 }, (_, i) => ({ id: String(i), data: { journal: j.id, day: localDay(new Date(2025, 0, i + 1)) } }) as Entry<Page>);
  assert.match(destinationError(j, today, today, full), /full/);
  assert.equal(destinationError(j, today, today, full, "0"), "");
  full[0].data.trashed = 1;
  assert.equal(destinationError(j, today, today, full), "");
  j.data.shelved = 1;
  assert.match(destinationError(j, today, today, []), /desk/);
});

test("journal search includes attached filenames and captions and skips removed prints", () => {
  const page = { body: "Walk", prints: [{ file: "leaf", caption: "Oak" }], removed: [{ file: "private" }] } as Page;
  assert.equal(
    entryText(page, (id) => id + ".png"),
    "Walk Oak leaf.png",
  );
});

import { memoryCandidates, pickMemory } from "./look.ts";

test("surprise memories include unstarred entries on other days but exclude blank, today, future and trash", () => {
  const page = (day: string, body: string, journal = "journal-a", trashed?: number) => ({ data: { day, body, journal, trashed } });
  const old = page("2025-05-19", "A walk");
  const other = page("2026-12-10", "Yesterday", "journal-b");
  const candidates = memoryCandidates([
    old,
    page("2025-05-19", "Another copy visible on the same day"),
    page("2025-05-20", " \n "),
    page("2026-12-11", "Today"),
    page("2026-12-12", "Future"),
    page("2025-05-21", "Deleted", "journal-a", 1),
    other,
  ], new Date(2026, 11, 11, 23, 59));
  assert.deepEqual(candidates, [old, other]);
  assert.equal(pickMemory(candidates, old.data, () => 0), other);
  assert.equal(pickMemory(candidates, other.data, () => 0), old);
  assert.equal(pickMemory([other], other.data, () => 0), other);
  assert.equal(pickMemory([], undefined, () => assert.fail("random called on an empty list")), undefined);
});

test("a photo or drawing without text is still a surprise memory", () => {
  const page = { day: "2026-12-01", body: "" };
  const photo = { data: { ...page, journal: "a", prints: [{ file: "sample-photo", style: "instant" as const, stick: "tape" as const, x: 0, y: 0, tilt: 0 }] } };
  const doodle = { data: { ...page, journal: "b", doodle: [{ w: 1, pts: [0, 0, 1, 1] }] } };
  const moodOnly = { data: { ...page, journal: "c", mood: "calm" } };
  const entries = [photo, moodOnly, doodle];
  assert.deepEqual(memoryCandidates(entries, new Date(2026, 11, 11)), [photo, doodle]);
  assert.equal(pickMemory([photo, doodle], undefined, () => 0.99), doodle);
  assert.deepEqual(entries, [photo, moodOnly, doodle]);
});

test("year grid announces today with aria-current=date and preserves written status and mood", () => {
  const today = "2026-12-28";

  // Current year: exactly one day is marked as the current date, even with no entry.
  const currentYearDays = Array.from({ length: 12 }, (_, m) => {
    const first = new Date(2026, m, 1);
    const key = localDay(first).slice(0, 7);
    return monthGrid(first, "monday").filter((d) => d.startsWith(key));
  }).flat();
  const markedCurrentYear = currentYearDays.filter((d) => yearDayA11y(d, today, false).ariaCurrent === "date");
  assert.deepEqual(markedCurrentYear, [today]);

  // Another year: no day is marked as the current date.
  const otherYearDays = Array.from({ length: 12 }, (_, m) => {
    const first = new Date(2025, m, 1);
    const key = localDay(first).slice(0, 7);
    return monthGrid(first, "monday").filter((d) => d.startsWith(key));
  }).flat();
  assert.equal(otherYearDays.filter((d) => yearDayA11y(d, today, false).ariaCurrent === "date").length, 0);

  // Written entry and mood on today's date are preserved alongside today cue.
  assert.deepEqual(yearDayA11y(today, today, true, "Calm"), {
    ariaLabel: `${pageDate(today)}, written, mood calm, today`,
    ariaCurrent: "date",
  });
  assert.deepEqual(yearDayA11y("2026-12-27", today, true, "Calm"), {
    ariaLabel: `${pageDate("2026-12-27")}, written, mood calm`,
    ariaCurrent: undefined,
  });
});
