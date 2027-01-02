import { useCallback, useEffect } from "react";
import { watchVisibleSync } from "../../../../../prefill-web/src/visible-sync";
import { readCiphertextCache, writeCiphertextCache } from "../../../../../prefill-web/src/record-cache";
import type { WriteRetryCoordinator } from "../../../../../prefill-web/src/write-retry";
import { getSharedMe } from "../../../../../prefill-web/src/spa";
import { api, errorMessage } from "../api";
import { applyJournalRecords, type JournalRecord } from "./applyJournalRecords";
import { cacheJournals } from "./journalWarmCache";
import { pendingBlobs, type SaveState, type Status } from "./journalStorageConfig";
import type { Content, Entry } from "./types";

type SyncState = {
  entries: { current: Map<string, Entry> };
  dirty: { current: Map<string, Content> };
  pendingRemote: { current: Map<string, Entry> };
  reportedOpen: { current: boolean };
  cursor: { current: number };
  timers: { current: Map<string, ReturnType<typeof setTimeout>> };
  retry: { current: WriteRetryCoordinator | null };
  warm: unknown;
  touch: () => void;
  setState: (patch: Partial<{ status: Status; save: SaveState; error: string | null }>) => void;
  freeBlob: (id: string) => Promise<void>;
};

export function useJournalSync({ entries, dirty, pendingRemote, reportedOpen, cursor, timers, retry, warm, touch, setState, freeBlob }: SyncState) {
  const applyRecords = useCallback(
    (records: JournalRecord[]) => applyJournalRecords({ entries, dirty, pendingRemote, reportedOpen }, records),
    [],
  );

  const pull = useCallback(async () => {
    const uid = getSharedMe()?.user.id ?? "";
    for (;;) {
      const page = await api.listRecords(cursor.current);
      await applyRecords(page.records);
      cursor.current = Math.max(cursor.current, page.next);
      if (uid && (page.records.length > 0 || page.next > 0)) {
        void writeCiphertextCache(uid, "journal", page.next, page.records);
      }
      if (!page.more) break;
    }
    if (uid) cacheJournals({ userId: uid, entries: entries.current, cursor: cursor.current });
    touch();
  }, [applyRecords]);

  // ── load, then keep in step with other devices
  useEffect(() => {
    let stopped = false;
    const sync = () => pull().catch(() => {});
    (async () => {
      const uid = getSharedMe()?.user.id ?? "";
      let hydrated = !!warm;
      if (!hydrated && uid) {
        const cached = await readCiphertextCache(uid, "journal");
        if (!stopped && cached && (cached.records.length > 0 || cached.cursor > 0)) {
          await applyRecords(cached.records);
          cursor.current = cached.cursor;
          cacheJournals({ userId: uid, entries: entries.current, cursor: cursor.current });
          touch();
          setState({ status: "ready" });
          hydrated = true;
        }
      }
      try {
        await pull();
        if (stopped) return;
        setState({ status: "ready" });
        for (const id of pendingBlobs()) void freeBlob(id);
      } catch (e) {
        if (!stopped && !hydrated) setState({ status: "error", error: errorMessage(e) });
      }
    })();
    const stopSync = watchVisibleSync(sync);
    const warnUnsaved = (event: BeforeUnloadEvent) => {
      if (!dirty.current.size) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warnUnsaved);
    const pending = timers.current;
    return () => {
      stopped = true;
      stopSync();
      window.removeEventListener("beforeunload", warnUnsaved);
      retry.current?.clear();
      pending.forEach(clearTimeout);
      pending.clear();
    };
  }, [applyRecords, pull, warm]);

  return pull;
}
