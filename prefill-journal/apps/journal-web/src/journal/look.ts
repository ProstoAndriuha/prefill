import type { Cover, Journal, Page, PageCount, Paper, Size } from "./types";

/** Labels and on-screen sizes. Kept apart from the store so it can be tested on its own. */

export const COVER_LABEL: Record<Cover, string> = { leather: "Leather", cloth: "Cloth", kraft: "Kraft", check: "Check", stripe: "Stripe" };
export const PAPER_LABEL: Record<Paper, string> = { lined: "Lined", dots: "Dot grid", grid: "Grid", blank: "Blank" };
export const SIZE_LABEL: Record<Size, string> = { pocket: "Pocket", a5: "A5", square: "Square" };

/** Width and height in CSS pixels: on the desk, and in the larger preview while making one. */
export const DESK_SIZE: Record<Size, [number, number]> = { pocket: [132, 192], a5: [168, 236], square: [176, 176] };
export const PREVIEW_SIZE: Record<Size, [number, number]> = { pocket: [180, 270], a5: [240, 340], square: [290, 290] };

export const countLabel = (n: PageCount) => (n ? `${n} pages` : "Endless");

/** The small line under the name plate on the desk, e.g. "Vol. 2 · A5 · lined" or "Square · Endless". */
export function plateLine(j: Pick<Journal, "volume" | "size" | "paper" | "pages">): string {
  return [j.volume > 1 ? `Vol. ${j.volume}` : "", SIZE_LABEL[j.size], j.pages ? PAPER_LABEL[j.paper].toLowerCase() : "Endless"].filter(Boolean).join(" · ");
}

export function countHint(n: PageCount): string {
  if (!n) return "Never fills up. You lose the feeling of a finished volume, so it is not the default.";
  return `About ${Math.round(n / 30)} months at a page a day. When it fills up it moves to the shelf and Volume 2 starts with the same cover.`;
}

// ── dates. A page belongs to the local calendar day it was written for.

const pad = (n: number) => String(n).padStart(2, "0");
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dayToDate = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** ISO 8601 week number: weeks start on Monday, and week 1 holds the year's first Thursday. */
export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  return Math.ceil(((t.getTime() - yearStart) / 86400000 + 1) / 7);
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Friday · week 50" and "11 December". */
export function deskHeading(d: Date): { kicker: string; title: string } {
  return { kicker: `${WEEKDAYS[d.getDay()]} · week ${isoWeek(d)}`, title: `${d.getDate()} ${MONTHS[d.getMonth()]}` };
}

/** When a journal was last written in, said the short way: "today", "yesterday", "Mon", "Nov 30", "Nov 30, 2025". */
export function lastWritten(day: string | null, today: Date): string {
  if (!day) return "not started";
  const d = dayToDate(day);
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const ago = Math.round((base.getTime() - d.getTime()) / 86400000);
  if (ago === 0) return "today";
  if (ago === 1) return "yesterday";
  if (ago > 1 && ago < 7) return WEEKDAYS[d.getDay()].slice(0, 3);
  const short = `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
  return d.getFullYear() === today.getFullYear() ? short : `${short}, ${d.getFullYear()}`;
}

/** Pages written in one journal, and the latest day among them. A day counts once. */
export function usage(journal: string, pages: { data: Pick<Page, "journal" | "day"> }[]): { used: number; last: string | null } {
  const days = new Set<string>();
  for (const p of pages) if (p.data.journal === journal) days.add(p.data.day);
  const last = [...days].sort().at(-1) ?? null;
  return { used: days.size, last };
}

/** "86 of 192 pages", or "23 pages" for an Endless journal. */
export const usedLine = (used: number, total: PageCount) => (total ? `${used} of ${total} pages` : `${used} ${used === 1 ? "page" : "pages"}`);
export const fillPercent = (used: number, total: PageCount) => (total ? Math.min(100, Math.round((used / total) * 100)) : 100);

// ── pens and pages

export const PEN_LABEL: Record<string, string> = { fountain: "Fountain", ballpoint: "Ballpoint", typewriter: "Typewriter", pencil: "Pencil", highlighter: "Highlighter" };

/** "Fri 11 Dec" */
export function pageDate(day: string): string {
  const d = dayToDate(day);
  return `${WEEKDAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
}

/** "6:40 PM" in the person's own clock. */
export const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);

/**
 * The days a journal's pages stand for, in order: every day written, plus today at the end
 * when it can still be written. A page's number is its place in this list, counting from 1.
 */
export function pageDays(written: Iterable<string>, today: string, writable: boolean): string[] {
  const days = new Set(written);
  if (writable) days.add(today);
  return [...days].sort();
}

const PROMPTS = [
  "What surprised you today?",
  "What did you notice on the way somewhere?",
  "Who made today better, and how?",
  "What are you looking forward to?",
  "What took longer than you thought?",
  "What would you tell yourself this morning?",
  "What did you eat that was worth remembering?",
  "What made you laugh?",
  "What is on your mind as you write this?",
  "What did you learn, even something small?",
  "What would you do again tomorrow?",
  "What sound or smell stayed with you?",
  "What did you put off, and why?",
  "Where were you happiest today?",
];

/** The same question for the same day on every device. */
export function promptFor(day: string, offset=0): string {
  const d = dayToDate(day);
  const start = new Date(d.getFullYear(), 0, 0);
  const n = Math.round((d.getTime() - start.getTime()) / 86400000);
  return PROMPTS[(n+offset) % PROMPTS.length];
}

// ── browsing: the calendar, On this day and search. All of it runs on decrypted pages in the browser.

export const MONTH_NAMES = MONTHS;

/** "December 2026" */
export const monthTitle = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

/** The 42 days (six weeks, starting Monday or Sunday) a month grid shows, as YYYY-MM-DD. */
export function monthGrid(month: Date, weekStart: "monday" | "sunday" = "monday"): string[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const back = weekStart === "sunday" ? first.getDay() : (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => localDay(new Date(first.getFullYear(), first.getMonth(), 1 - back + i)));
}

/** The first line of a page, cut to `max` characters at a word. */
export function firstLine(body: string, max = 90): string {
  const line = body.trim().split(/\n+/)[0]?.trim() ?? "";
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).trimEnd()}…`;
}

/** Pages written on today's month and day in earlier years, newest first. */
export function onThisDay<T extends { data: Pick<Page, "day" | "body"> }>(pages: T[], today: Date): T[] {
  const md = localDay(today).slice(4);
  const year = String(today.getFullYear());
  return pages.filter((p) => p.data.day.slice(4) === md && p.data.day.slice(0, 4) < year && p.data.body.trim()).sort((a, b) => (a.data.day < b.data.day ? 1 : -1));
}

type MemoryDay = Pick<Page, "journal" | "day">;
type MemoryPage = MemoryDay & Pick<Page, "body" | "prints" | "doodle" | "trashed">;

/** A memory opens a journal day; multiple visible copies of that day are one choice. */
export function memoryCandidates<T extends { data: MemoryPage }>(pages: readonly T[], today: Date): T[] {
  const currentDay = localDay(today);
  const seen = new Set<string>();
  return pages.filter(({ data: p }) => {
    if (p.trashed || p.day >= currentDay || !(p.body.trim() || p.prints?.length || p.doodle?.length)) return false;
    const key = JSON.stringify([p.journal, p.day]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function pickMemory<T extends { data: MemoryDay }>(
  candidates: readonly T[],
  previous: MemoryDay | undefined,
  random = Math.random,
): T | undefined {
  const alternatives = previous
    ? candidates.filter(({ data }) => data.journal !== previous.journal || data.day !== previous.day)
    : candidates;
  const choices = alternatives.length ? alternatives : candidates;
  return choices.length ? choices[Math.floor(random() * choices.length)] : undefined;
}

/** How many days in a row, ending today or yesterday, have a page. */
export function currentRun(days: Iterable<string>, today: Date): number {
  const set = new Set(days);
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!set.has(localDay(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (set.has(localDay(d))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

/** The longest run of consecutive written days. */
export function longestRun(days: Iterable<string>): number {
  const sorted = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let prev: Date | null = null;
  for (const day of sorted) {
    const d = dayToDate(day);
    run = prev && Math.round((d.getTime() - prev.getTime()) / 86400000) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

/** Search words: lower case, at least one letter or digit each. */
export const searchTerms = (q: string) => q.toLowerCase().split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t));

/** True when every term appears somewhere in the text. */
export const matches = (text: string, terms: string[]) => {
  const t = text.toLowerCase();
  return terms.length > 0 && terms.every((term) => t.includes(term));
};

/** A short piece of text around the first term, split so the terms can be marked. */
export function snippet(text: string, terms: string[], width = 80): { text: string; hit: boolean }[] {
  const flat = text.replace(/\s+/g, " ").trim();
  const lower = flat.toLowerCase();
  const positions = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0);
  const at = positions.length ? Math.min(...positions) : 0;
  let start = Math.max(0, at - Math.floor(width / 3));
  if (start > 0) start = flat.indexOf(" ", start) + 1 || start;
  let end = Math.min(flat.length, start + width);
  if (end < flat.length) end = flat.lastIndexOf(" ", end) > start ? flat.lastIndexOf(" ", end) : end;
  const piece = `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
  if (!terms.length) return [{ text: piece, hit: false }];
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return piece.split(re).filter(Boolean).map((part) => ({ text: part, hit: terms.includes(part.toLowerCase()) }));
}

const MONTH_INDEX = new Map(MONTHS.flatMap((m, i) => [[m.toLowerCase(), i] as const, [m.slice(0, 3).toLowerCase(), i] as const, [m.slice(0, 4).toLowerCase(), i] as const]));
const WEEKDAY_INDEX = new Map(WEEKDAYS.flatMap((d, i) => [[d.toLowerCase(), i] as const, [d.slice(0, 3).toLowerCase(), i] as const]));

/**
 * A date typed into search: "today", "yesterday", "march 3", "3 mar", "march 3 2025",
 * "last friday", "friday", or "2025-03-03". A day without a year means the latest one
 * that isn't in the future. Null when it isn't a date.
 */
export function parseDay(raw: string, today: Date): string | null {
  const q = raw.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ");
  if (!q) return null;
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (q === "today") return localDay(base);
  if (q === "yesterday") return localDay(new Date(base.getFullYear(), base.getMonth(), base.getDate() - 1));
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q);
  if (iso) return valid(+iso[1], +iso[2] - 1, +iso[3]);
  const wd = /^(last )?([a-z]+)$/.exec(q);
  if (wd && WEEKDAY_INDEX.has(wd[2])) {
    const want = WEEKDAY_INDEX.get(wd[2])!;
    let back = (base.getDay() - want + 7) % 7;
    if (back === 0 && wd[1]) back = 7;
    return localDay(new Date(base.getFullYear(), base.getMonth(), base.getDate() - back));
  }
  const md = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(q) ?? null;
  const dm = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)\.?(?: (\d{4}))?$/.exec(q) ?? null;
  const [month, day, year] = md ? [md[1], +md[2], md[3]] : dm ? [dm[2], +dm[1], dm[3]] : [null, 0, undefined];
  if (!month || !MONTH_INDEX.has(month)) return null;
  const m = MONTH_INDEX.get(month)!;
  if (year) return valid(+year, m, day);
  const thisYear = valid(base.getFullYear(), m, day);
  if (!thisYear) return null;
  return thisYear > localDay(base) ? valid(base.getFullYear() - 1, m, day) : thisYear;
}

function valid(y: number, m: number, d: number): string | null {
  const date = new Date(y, m, d);
  return date.getFullYear() === y && date.getMonth() === m && date.getDate() === d ? localDay(date) : null;
}

/** Accessible label and aria-current state for a day button in the year grid. */
export function yearDayA11y(
  day: string,
  today: string,
  written: boolean,
  moodLabel?: string,
): { ariaLabel: string; ariaCurrent: "date" | undefined } {
  const isToday = day === today;
  const ariaLabel = `${pageDate(day)}${written ? ", written" : ""}${moodLabel ? `, mood ${moodLabel.toLowerCase()}` : ""}${isToday ? ", today" : ""}`;
  return { ariaLabel, ariaCurrent: isToday ? "date" : undefined };
}
