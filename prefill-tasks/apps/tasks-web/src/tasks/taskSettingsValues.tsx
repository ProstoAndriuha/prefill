import { shortDate, dayKey } from "./dates";
import { type List, type Prefs, type Task } from "./types";


export const seg =
  "flex flex-wrap border border-ink [&>button]:h-[30px] [&>button]:border-r [&>button]:border-ink [&>button]:bg-card [&>button]:px-3 [&>button]:font-mono [&>button]:text-[12px] [&>button:last-child]:border-r-0 [&>button[aria-pressed=true]]:bg-ink [&>button[aria-pressed=true]]:text-paper [&>button:disabled]:cursor-not-allowed [&>button:disabled]:text-off [&>button:disabled]:opacity-45 max-md:[&>button]:h-10";

export const sel = "h-8 border border-ink bg-card px-2 font-mono text-[12.5px] max-md:h-10";

export const link = "font-mono text-[12px] underline underline-offset-4";

export const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);

export const snoozeName = (m: number) => (m === 1440 ? "Tomorrow" : m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} min`);

export const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  return shortDate(dayKey(new Date(ms)));
};

export type PrefProps = { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void };

export /** What an export file holds. Readable by people, and not encrypted. */
type ExportFile = { app: "prefill-tasks"; version: 1; exported: string; lists: (List & { id: string })[]; tasks: Task[] };
