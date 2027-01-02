import { vault } from "../crypto/client";
import { report } from "../report";
import { isContent, type Content, type Entry } from "./types";

export type JournalRecord = { id: string; version: number; deleted: boolean; ciphertext: string };

type RecordState = {
  entries: { current: Map<string, Entry> };
  dirty: { current: Map<string, Content> };
  pendingRemote: { current: Map<string, Entry> };
  reportedOpen: { current: boolean };
};

export async function applyJournalRecords(
  { entries, dirty, pendingRemote, reportedOpen }: RecordState,
  records: JournalRecord[],
) {
    const live = records.filter((r) => !r.deleted);
    const opened = live.length ? await vault.openRecords(live.map((r) => ({ id: r.id, ciphertext: r.ciphertext }))) : [];
    const unreadable = opened.filter((d) => !isContent(d)).length;
    if (unreadable && !reportedOpen.current) {
      // Records that won't decrypt or parse: only the count is sent, never anything about them.
      reportedOpen.current = true;
      void report("sync", new Error("records did not open"), { count: String(unreadable) });
    }
    const byId = new Map(live.map((r, i) => [r.id, opened[i]]));
    for (const r of records) {
      const keepLocal = dirty.current.has(r.id);
      if (r.version <= (entries.current.get(r.id)?.version ?? 0)) continue;
      if (r.deleted) {
        if (keepLocal) continue;
        entries.current.delete(r.id);
        dirty.current.delete(r.id);
        continue;
      }
      const data = byId.get(r.id);
      if ((data as {driveTrash?:number} | undefined)?.driveTrash) { entries.current.delete(r.id); continue; }
      if (!isContent(data)) continue;
      if (keepLocal) {
        if (r.version > (pendingRemote.current.get(r.id)?.version ?? 0))
          pendingRemote.current.set(r.id, { id: r.id, version: r.version, data });
        continue;
      }
      entries.current.set(r.id, { id: r.id, version: r.version, data });
    }
}
