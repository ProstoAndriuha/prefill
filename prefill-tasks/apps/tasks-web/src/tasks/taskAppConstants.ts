import { useEffect, useState } from "react";
import { dayKey } from "./dates";
import type { ShowDone } from "./types";

export const UNDO_MS = 4000;

export function useDay(): string {
  const [day, setDay] = useState(dayKey);
  useEffect(() => {
    const t = setInterval(() => setDay((d) => (d === dayKey() ? d : dayKey())), 30_000);
    return () => clearInterval(t);
  }, []);
  return day;
}

export const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export const DELETE_UNDO_MS = 6000;

export const SHOW_DONE: [ShowDone, string][] = [
  ["day", "Today"],
  ["week", "This week"],
  ["always", "Always"],
  ["hidden", "Hidden"],
];
