import { useJournalSync } from "./useJournalSync";
import { readWarmJournals } from "./journalWarmCache";
import { isRateLimitError, WriteRetryCoordinator } from "../../../../../prefill-web/src/write-retry";
import { getSharedMe } from "../../../../../prefill-web/src/spa";
import { matchesSave } from "./copies";
import { useReducer, useRef } from "react";
import { api, ApiError, errorMessage } from "../api";
import { vault } from "../crypto/client";
import {
  type Content,
  type Entry,
} from "./types";

import { type Status, type SaveState, type Developing, SAVE_DELAY_MS, RETRY_MS, remember, forget } from "./journalStorageConfig";
export { type Status, type SaveState, type Developing, type AddProblem, NEW_JOURNAL } from "./journalStorageConfig";

/**
 * The journals and pages of one signed-in, unlocked account (the same sync as prefill Notes).
 *
 * - Everything is decrypted in the worker and held in memory only.
 * - Edits show immediately and are saved a moment later.
 * - Each write names the version it started from. If another device got there first, a
 *   journal's settings take this device's change on top of theirs, and a page keeps both:
 *   theirs stays and ours is saved as a second page for the same day, so nothing written is lost.
 * - A poll and focus/online events pull changes made on other devices.
 */
export function useJournalStorage() {
  const userId = getSharedMe()?.user.id ?? "";
  // A pull replaces the shared cache. Re-running load cleanup on each replacement
  // would cancel pending saves and rate-limit retries.
  const cached = readWarmJournals();
  const warm = useRef(cached && cached.userId === userId ? cached : null).current;
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [state, setState] = useReducer(
    (s: { status: Status; save: SaveState; error: string | null }, patch: Partial<{ status: Status; save: SaveState; error: string | null }>) => ({ ...s, ...patch }),
    { status: (warm ? "ready" : "loading") as Status, save: { kind: "saved" } as SaveState, error: null },
  );

  const entries = useRef(warm ? warm.entries : new Map<string, Entry>());
  /** Edits not yet confirmed by the server, newest content per record. */
  const dirty = useRef(new Map<string, Content>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const chains = useRef(new Map<string, Promise<void>>());
  const retry = useRef<WriteRetryCoordinator | null>(null);
  if (!retry.current) {
    retry.current = new WriteRetryCoordinator({
      writeOne: (id) => {
        const next = (chains.current.get(id) ?? Promise.resolve()).then(() => writeOnceRef.current(id));
        chains.current.set(id, next);
        return next;
      },
      onWaitingChange: (pending, retryAt) => {
        if (pending > 0) setState({ save: { kind: "waiting", pending, retryAt } });
      },
    });
  }
  const writeOnceRef = useRef<(id: string) => Promise<void>>(async () => {});
  const cursor = useRef(warm ? warm.cursor : 0);
  const reportedOpen = useRef(false);
  const developing = useRef(new Map<string, Developing>());
  /** The last refusal for a record that the server won't take as it is (out of storage…). */
  const refused = useRef(new Map<string, unknown>());
  const touch = () => bump();

  // Polling can advance past a dirty record before its write reports a conflict.
  const pendingRemote = useRef(new Map<string, Entry>());
  const uncertain = useRef(new Map<string, Set<string>>());

  const pull = useJournalSync({
    entries, dirty, pendingRemote, reportedOpen, cursor, timers, retry, warm, touch, setState, freeBlob,
  });

  // ── saving
  async function conflict(id: string) {
    await pull();
    const mine = dirty.current.get(id); // includes typing during the request
    const theirs = pendingRemote.current.get(id);
    if (!mine) return;
    if (!theirs) throw new Error("Could not load the latest record");
    pendingRemote.current.delete(id);
    const ownSave = matchesSave(theirs.data, mine, uncertain.current.get(id));
    uncertain.current.delete(id);
    if (ownSave) {
      entries.current.set(id, { ...theirs, data: mine });
      if (matchesSave(theirs.data, mine)) dirty.current.delete(id);
      else schedule(id);
      return;
    }
    entries.current.set(id, theirs);
    dirty.current.delete(id);
    if ((mine.type === "journal" || mine.type === "settings") && theirs && theirs.data.type === mine.type) {
      theirs.data = { ...theirs.data, ...mine } as Content;
      dirty.current.set(id, theirs.data);
      schedule(id);
    } else if (mine.type === "page") {
      create({ ...mine, updated: Date.now() });
    }
    touch();
  }

  async function writeOnce(id: string) {
    const mine = dirty.current.get(id);
    const entry = entries.current.get(id);
    if (!mine || !entry || retry.current?.enqueueIfCoolingDown(id)) return;
    setState({ save: { kind: "saving" } });
    try {
      const res = await api.putRecord(id, entry.version, await vault.sealRecord(id, mine), ["file","image"].includes(mine.type) ? "file" : ("trash" in mine && mine.trash || "trashed" in mine && mine.trashed) ? "trash" : "record");
      const now = entries.current.get(id);
      if (now) now.version = res.version;
      uncertain.current.delete(id);
      const remote = pendingRemote.current.get(id);
      if (remote && remote.version <= res.version) pendingRemote.current.delete(id);
      else if (remote && dirty.current.get(id) === mine) {
        entries.current.set(id, remote);
        pendingRemote.current.delete(id);
      }
      // Changed again while this was in flight? Keep it dirty and save again.
      if (dirty.current.get(id) === mine) {
        dirty.current.delete(id);
        retry.current?.drop(id);
      } else {
        schedule(id);
      }
      if (retry.current?.isCoolingDown() && retry.current.pendingCount > 0) {
        setState({ save: { kind: "waiting", pending: retry.current.pendingCount, retryAt: retry.current.retryAt } });
      } else {
        setState({ save: dirty.current.size ? { kind: "saving" } : { kind: "saved" } });
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "version_conflict") {
        try {
          await conflict(id);
        } catch {
          setState({ save: { kind: "offline" } });
          scheduleRetry(id);
          return;
        }
        setState({ save: dirty.current.size ? { kind: "saving" } : { kind: "saved" } });
      } else if (e instanceof ApiError && e.code === "record_deleted") {
        entries.current.delete(id);
        dirty.current.delete(id);
        retry.current?.drop(id);
        setState({ save: { kind: "saved" } });
      } else if (e instanceof ApiError && isRateLimitError(e)) {
        clearTimeout(timers.current.get(id));
        timers.current.delete(id);
        const { pending, retryAt } = retry.current!.deferAfterRateLimit(id, e.retryAfterMs);
        setState({ save: { kind: "waiting", pending, retryAt } });
      } else if (e instanceof ApiError && e.status !== 0 && e.status < 500) {
        // Refused for good (out of storage, unverified…): keep the change, say why, don't hammer.
        retry.current?.drop(id);
        refused.current.set(id, e);
        setState({ save: { kind: "error", message: errorMessage(e) } });
      } else {
        const attempts = uncertain.current.get(id) ?? new Set<string>();
        // Bound memory during prolonged outages. Unknown drafts still get preserved.
        attempts.add(JSON.stringify(mine));
        if (attempts.size > 5) attempts.delete(attempts.values().next().value!);
        uncertain.current.set(id, attempts);
        setState({ save: { kind: "offline" } });
        scheduleRetry(id);
      }
    }
    touch();
  }
  writeOnceRef.current = writeOnce;

  /** Writes to one record are strictly one after another, so versions never race. */
  function flush(id: string): Promise<void> {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    if (retry.current?.enqueueIfCoolingDown(id)) {
      return Promise.resolve();
    }
    const next = (chains.current.get(id) ?? Promise.resolve()).then(() => writeOnce(id));
    chains.current.set(id, next);
    return next;
  }

  /** Give a deleted file's room back. If the bucket can't be reached it is remembered and retried. */
  async function freeBlob(id: string) {
    try {
      await api.deleteBlob(id);
      forget(id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) forget(id);
      else remember(id);
    }
  }

  function scheduleRetry(id: string) {
    clearTimeout(timers.current.get(id));
    timers.current.set(id, setTimeout(() => void flush(id), RETRY_MS));
  }

  function schedule(id: string) {
    // Keep the first deadline even while typing continuously.
    if (timers.current.has(id)) return;
    if (retry.current?.enqueueIfCoolingDown(id)) return;
    timers.current.set(id, setTimeout(() => void flush(id), SAVE_DELAY_MS));
  }

  // ── actions
  function edit<T extends Content>(id: string, change: (data: T) => T) {
    const entry = entries.current.get(id);
    if (!entry) return;
    const data = change(entry.data as T);
    entry.data = data;
    dirty.current.set(id, data);
    setState({ save: { kind: "saving" } });
    touch();
    schedule(id);
  }

  function create(data: Content, id: string = crypto.randomUUID()): string {
    entries.current.set(id, { id, version: 0, data });
    dirty.current.set(id, data);
    touch();
    void flush(id);
    return id;
  }


  return {
    state,
    setState,
    entries,
    dirty,
    timers,
    chains,
    developing,
    refused,
    touch,
    pendingRemote,
    uncertain,
    pull,
    flush,
    edit,
    create,
    freeBlob,
  };
}

export { remember, forget };
