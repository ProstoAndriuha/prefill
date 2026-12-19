import { hasPageContent } from "./copies.ts";
/** Export to Markdown and files, and import from dated text files. Pure, so it can be tested. */
import { inks, strokePath } from "./media.ts";
import type { FileRec, Page, Stroke } from "./types";

// ── Markdown

/** A name that is safe as a folder or file name on every system. */
export function safeName(name: string, fallback = "Untitled"): string {
  const s = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  // Cut by character, not UTF-16 unit, so a shortened name never ends in half an emoji.
  return Array.from(s).slice(0, 80).join("") || fallback;
}

/** A saved path as a Markdown link target: every name is encoded, the directory separators stay. */
export function linkPath(path: string): string {
  return path
    .split("/")
    .map((part) => encodeURIComponent(part).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29")))
    .join("/");
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "Friday 11 December 2026", the same on every device whatever its language settings. */
function longDate(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** The file names a day's prints are saved under, next to the day's Markdown. */
export function printFileName(day: string, n: number, rec: FileRec): string {
  const ext = rec.name.match(/\.(\w{1,8})$/)?.[1]?.toLowerCase() ?? "bin";
  const base = safeName(rec.name.replace(/\.\w{1,8}$/, ""), "file").replace(/\s+/g, "-");
  return `files/${day}-${n}-${base}.${ext}`;
}

/**
 * One day as Markdown: a dated heading, what was written, then its prints as links to the
 * files saved beside it, and a drawing if there is one. Extra copies of the day follow a rule.
 */
export function pageMarkdown(pages: Page[], files: Map<string, FileRec>): string {
  const day = pages[0].day;
  const parts = [`# ${longDate(day)}`];
  let n = 0;
  pages.forEach((page, i) => {
    if (i && !hasPageContent(page)) return;
    if (i) parts.push("---", "*Additional copy*");
    if (page.body.trim()) parts.push(page.body.trim());
    for (const p of page.prints ?? []) {
      const rec = files.get(p.file);
      if (!rec) continue;
      n++;
      const href = linkPath(printFileName(day, n, rec));
      const label = (p.caption ?? "").replace(/[[\]]/g, "");
      parts.push(rec.mime.startsWith("image/") ? `![${label}](${href})` : `[${label || rec.name.replace(/[[\]]/g, "")}](${href})`);
    }
    if (page.doodle?.length) parts.push(`![Doodle](files/${day}-doodle${i ? `-${i + 1}` : ""}.svg)`);
  });
  return `${parts.join("\n\n")}\n`;
}

/** A doodle as a standalone SVG, drawn on a page 600 pixels wide. */
export function doodleSvg(strokes: Stroke[], width = 600): string {
  const height = Math.max(100, ...strokes.flatMap((s) => s.pts.filter((_, i) => i % 2))) + 20;
  const paths = strokes
    .map((s) => `<path d="${strokePath(s, width)}" fill="none" stroke="${s.ink ? inks[s.ink] : "#0b0b0b"}" stroke-width="${s.w}" stroke-linecap="square"/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${paths}</svg>\n`;
}

// ── import

/**
 * The day a file belongs to, from a date in its name: 2026-12-11, 2026_12_11 or 20261211.
 * Null when the name has no real date.
 */
export function dayFromName(name: string): string | null {
  const m = name.match(/(\d{4})[-_.]?(\d{2})[-_.]?(\d{2})/);
  if (!m) return null;
  const [, y, mo, d] = m.map(Number);
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || y < 1900) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

const STANDALONE_NUMERIC_DATE = /^\d{4}[-_.]?\d{2}[-_.]?\d{2}$/;
const STANDALONE_LONG_DATE = new RegExp(
  `^(?:(${WEEKDAYS.join("|")})\\s+)?(\\d{1,2})\\s+(${MONTHS.join("|")})\\s+(\\d{4})$`,
  "i",
);

/** Day (YYYY-MM-DD) when a line is a standalone Markdown date heading, or null otherwise. */
function standaloneDateHeadingDay(line: string): string | null {
  const heading = line.match(/^#{1,3}[ \t]+(.+?)[ \t]*#*$/)?.[1]?.trim();
  if (!heading) return null;
  if (STANDALONE_NUMERIC_DATE.test(heading)) return dayFromName(heading);
  const longMatch = heading.match(STANDALONE_LONG_DATE);
  if (!longMatch) return null;
  const [, weekday, rawDay, rawMonth, rawYear] = longMatch;
  const y = Number(rawYear);
  const mo = MONTHS.findIndex((m) => m.toLowerCase() === rawMonth.toLowerCase());
  const d = Number(rawDay);
  if (y < 1900 || mo < 0) return null;
  const date = new Date(y, mo, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d) return null;
  if (weekday && WEEKDAYS[date.getDay()].toLowerCase() !== weekday.toLowerCase()) return null;
  return `${rawYear}-${String(mo + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** What to keep of an imported file: drop a standalone date heading when it matches the imported day. */
export function importBody(text: string, day?: string): string {
  const lines = text.replace(/\r\n?/g, "\n").replace(/^\ufeff/, "").split("\n");
  const headingDay = standaloneDateHeadingDay(lines[0] ?? "");
  if (headingDay && (!day || headingDay === day)) lines.shift();
  return lines.join("\n").trim();
}

/**
 * The writes one import batch makes: every file for a day is appended to what the day already has,
 * in selection order, so a batch that names the same day twice cannot overwrite its first file.
 * Days are returned in the order they first appear.
 */
export function groupImports(entries: readonly { day: string; body: string }[], before: (day: string) => string): { day: string; body: string }[] {
  const days = new Map<string, string>();
  for (const entry of entries) {
    const text = entry.body.trim();
    if (!text) continue;
    const have = days.get(entry.day) ?? before(entry.day).trim();
    days.set(entry.day, have ? `${have}\n\n${text}` : text);
  }
  return [...days].map(([day, body]) => ({ day, body }));
}
