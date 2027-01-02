import { randomUUID } from "node:crypto";


import { isFile, isJournal, isPage, type Entry, type FileRec, type Journal, type Page } from "../../../prefill-journal/apps/journal-web/src/journal/types.ts";

import { dayKey } from "../../../prefill-tasks/apps/tasks-web/src/tasks/dates.ts";
import { CliError } from "../args.ts";
import { PrefillClient } from "../client.ts";


export type LoadedJournal = {
  journals: Entry<Journal>[];
  pages: Entry<Page>[];
  files: Entry<FileRec>[];
};

export async function loadAll(client: PrefillClient): Promise<LoadedJournal> {
  const rows = await client.listRecords<Record<string, unknown>>("journal");
  const journals: Entry<Journal>[] = [];
  const pages: Entry<Page>[] = [];
  const files: Entry<FileRec>[] = [];
  for (const r of rows) {
    if ("driveTrash" in r.data && r.data.driveTrash) continue;
    const entry = { id: r.id, version: r.version, data: r.data as unknown as Journal | Page | FileRec };
    if (isJournal(entry)) journals.push(entry);
    else if (isPage(entry)) pages.push(entry);
    else if (isFile(entry)) files.push(entry);
  }
  journals.sort((a, b) => a.data.created - b.data.created);
  pages.sort((a, b) => b.data.day.localeCompare(a.data.day));
  return { journals, pages, files };
}

export async function ensureJournal(client: PrefillClient, journals: Entry<Journal>[], ref?: string): Promise<Entry<Journal>> {
  const live = journals.filter((j) => !j.data.trashed);
  if (ref) {
    const byId = live.find((j) => j.id === ref);
    if (byId) return byId;
    const byName = live.find((j) => j.data.name.toLowerCase() === ref.toLowerCase());
    if (byName) return byName;
    throw new CliError("not_found", `Journal not found: ${ref}`);
  }
  const active = live.find((j) => !j.data.shelved) ?? live[0];
  if (active) return active;

  // Auto-create default "Daily" journal just like the web app does
  const id = randomUUID();
  const data: Journal = {
    type: "journal",
    name: "Daily",
    cover: "leather",
    size: "a5",
    paper: "lined",
    pages: 192,
    band: true,
    ribbon: true,
    prompts: false,
    colour: false,
    volume: 1,
    created: Date.now(),
  };
  const written = await client.putRecord("journal", id, 0, data, "record");
  return { id, version: written.version, data };
}

export function normalizeDay(day: string): string {
  if (day.toLowerCase() === "today") return dayKey(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new CliError("invalid_argument", `Expected date as YYYY-MM-DD or "today", got ${JSON.stringify(day)}`);
  }
  return day;
}
