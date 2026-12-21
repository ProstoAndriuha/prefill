import { matchesSave } from "./copies.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { dayFromName, doodleSvg, groupImports, importBody, linkPath, pageMarkdown, printFileName, safeName } from "./transfer.ts";
import type { FileRec, Page } from "./types.ts";

test("names are safe on every system", () => {
  assert.equal(safeName('Trip: "Goa/Kerala"'), "Trip Goa Kerala");
  assert.equal(safeName("..."), "Untitled");
});

const page = (p: Partial<Page>): Page => ({ type: "page", journal: "j", day: "2026-12-11", body: "", created: 1, updated: 1, ...p });
const photo: FileRec = { type: "file", name: "IMG 2041.JPG", mime: "image/jpeg", size: 3, data: "", created: 1 };

test("a day becomes Markdown with its prints beside it", () => {
  const md = pageMarkdown(
    [page({ body: "First frost.", prints: [{ file: "f", style: "instant", stick: "tape", x: 0, y: 0, tilt: 0, caption: "the [car]" }], doodle: [{ w: 2, pts: [0, 0] }] })],
    new Map([["f", photo]]),
  );
  assert.equal(md, "# Friday 11 December 2026\n\nFirst frost.\n\n![the car](files/2026-12-11-1-IMG-2041.jpg)\n\n![Doodle](files/2026-12-11-doodle.svg)\n");
  assert.equal(printFileName("2026-12-11", 1, photo), "files/2026-12-11-1-IMG-2041.jpg");
  assert.match(doodleSvg([{ w: 2, pts: [0.5, 10] }]), /<path d="M300 10h0.01"/);
});

function printMarkdown(rec: FileRec, caption = "") {
  const prints: Page["prints"] = [{ file: "f", style: "instant", stick: "tape", x: 0, y: 0, tilt: 0, caption }];
  return pageMarkdown([page({ prints })], new Map([["f", rec]]));
}

test("Markdown links resolve to the saved file names", () => {
  assert.equal(linkPath("a b/c#d(e).txt"), "a%20b/c%23d%28e%29.txt");
  assert.match(printMarkdown({ ...photo, name: "trip#1.jpg" }), /!\[\]\(files\/2026-12-11-1-trip%231\.jpg\)/);
  assert.match(printMarkdown({ ...photo, name: "50%.png" }), /!\[\]\(files\/2026-12-11-1-50%25\.png\)/);
  assert.match(printMarkdown({ ...photo, name: "plan (draft).pdf", mime: "application/pdf" }), /\[plan \(draft\)\.pdf\]\(files\/2026-12-11-1-plan-%28draft%29\.pdf\)/);
});

test("a long name is cut by character, so its link stays valid", () => {
  const name = `${"a".repeat(79)}😀.jpg`;
  assert.equal(Array.from(safeName(name.replace(/\.\w{1,8}$/, ""))).length, 80);
  assert.match(printMarkdown({ ...photo, name }), /%F0%9F%98%80\.jpg\)/);
});

test("an isolated surrogate is replaced consistently in the file and link", () => {
  const rec = { ...photo, name: "trip\uD800.jpg" };
  const path = printFileName("2026-12-11", 1, rec);
  assert.equal(path, "files/2026-12-11-1-trip\uFFFD.jpg");
  assert.ok(printMarkdown(rec).includes(`](${linkPath(path)})`));
});

test("caption line breaks and a trailing backslash cannot break the link", () => {
  assert.ok(printMarkdown(photo, "two\nlines\\").includes("![two lines\\\\](files/2026-12-11-1-IMG-2041.jpg)"));
});

test("imported files are dated by their names", () => {
  assert.equal(dayFromName("2026-12-11.md"), "2026-12-11");
  assert.equal(dayFromName("journal_20240229.txt"), "2024-02-29");
  assert.equal(dayFromName("2023-02-29.md"), null);
  assert.equal(dayFromName("notes.md"), null);
  assert.equal(importBody("# Friday 11 December 2026\n\nFirst frost.\n"), "First frost.");
  assert.equal(importBody("# Groceries\nmilk"), "# Groceries\nmilk");
});

test("importBody keeps meaningful headings with years or mismatched dates and strips matching Journal headings", () => {
  assert.equal(importBody("# My goals for 2026\nRun", "2026-01-03"), "# My goals for 2026\nRun");
  assert.equal(importBody("# My goals for 2026", "2026-01-03"), "# My goals for 2026");
  assert.equal(importBody("# 2026-01-03 recap\nRun", "2026-01-03"), "# 2026-01-03 recap\nRun");
  assert.equal(importBody("# Friday 11 December 2026 — Notes\nWalked home.", "2026-12-11"), "# Friday 11 December 2026 — Notes\nWalked home.");

  // Standalone date headings are stripped only when they match the imported day
  assert.equal(importBody("# Saturday 3 January 2026\n\nRun", "2026-01-03"), "Run");
  assert.equal(importBody("# 2026-01-03\n\nRun", "2026-01-03"), "Run");
  assert.equal(importBody("# Friday 11 December 2026\n\nRemember that day.", "2026-12-12"), "# Friday 11 December 2026\n\nRemember that day.");
  assert.equal(importBody("# 2026-12-11\n\nRemember that day.", "2026-12-12"), "# 2026-12-11\n\nRemember that day.");

  // Round trip through Journal's Markdown exporter
  const exported = pageMarkdown([page({ day: "2026-01-03", body: "# My goals for 2026\n\nRun" })], new Map());
  assert.equal(importBody(exported, "2026-01-03"), "# My goals for 2026\n\nRun");
  const exportedPlain = pageMarkdown([page({ day: "2026-12-11", body: "First frost." })], new Map());
  assert.equal(importBody(exportedPlain, "2026-12-11"), "First frost.");
});

test("a batch appends every file for a day instead of overwriting the first", () => {
  const before = (day: string) => (day === "2026-12-11" ? "Existing" : "");
  assert.deepEqual(
    groupImports(
      [
        { day: "2026-12-11", body: "Morning" },
        { day: "2026-12-11", body: "Evening" },
      ],
      before,
    ),
    [{ day: "2026-12-11", body: "Existing\n\nMorning\n\nEvening" }],
  );
});

test("a batch keeps selection order across days and writes each day once", () => {
  assert.deepEqual(
    groupImports(
      [
        { day: "2026-12-12", body: "Noon" },
        { day: "2026-12-11", body: "Morning" },
        { day: "2026-12-12", body: "Night" },
      ],
      () => "",
    ),
    [
      { day: "2026-12-12", body: "Noon\n\nNight" },
      { day: "2026-12-11", body: "Morning" },
    ],
  );
});

test("empty files add nothing and do not make a day", () => {
  assert.deepEqual(groupImports([{ day: "2026-12-11", body: " \n" }], () => "Existing"), []);
});

test("empty extra pages leave no divider, but drawings and other drafts survive", () => {
  const first = page({ body: "One" });
  const blank = page({ body: " \n" });
  assert.equal(pageMarkdown([first, blank], new Map()), pageMarkdown([first], new Map()));
  const drawing = page({ doodle: [{ w: 2, pts: [1, 2] }] });
  const md = pageMarkdown([first, blank, drawing, page({ body: "Two" })], new Map());
  assert.match(md, /doodle-3.svg/);
  assert.match(md, /Additional copy\*\n\nTwo/);
});

test("recognize an unacknowledged save without treating divergent edits as local", () => {
  const old = page({ body: "One" });
  const current = page({ body: "One more" });
  const attempts = new Set([JSON.stringify(old)]);
  assert.ok(matchesSave({ ...current }, current));
  assert.ok(matchesSave(old, current, attempts));
  assert.ok(!matchesSave(old, current));
  assert.ok(!matchesSave({ ...old, starred: true }, current, attempts));
  assert.ok(!matchesSave(page({ body: "Other" }), current, attempts));
});
