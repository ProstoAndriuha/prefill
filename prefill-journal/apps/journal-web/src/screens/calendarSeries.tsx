import type { Entry, Journal } from "../journal/types";


export const seriesOf = (j: Entry<Journal>) => j.data.series ?? j.id;

export function seriesList(journals: Entry<Journal>[]): { key: string; name: string }[] {
  const by = new Map<string, Entry<Journal>>();
  for (const j of journals) {
    const k = seriesOf(j);
    const seen = by.get(k);
    if (!seen || j.data.volume > seen.data.volume) by.set(k, j);
  }
  return [...by.entries()].map(([key, j]) => ({ key, name: j.data.name || "Untitled" }));
}

export type MoodLookup = (id?: string) => { id: string; label: string; color: string } | undefined;
