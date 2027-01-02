import { useNoteCollections } from "./store.collections";
import { pendingBlobs, freeStoredBlob } from "./store.pending";
import { noteEdits, noteAttachments } from "./store.actions";
import { watchVisibleSync } from "../../../../../prefill-web/src/visible-sync";
import { isRateLimitError, WriteRetryCoordinator } from "../../../../../prefill-web/src/write-retry";
import { readCiphertextCache, writeCiphertextCache } from "../../../../../prefill-web/src/record-cache";
import { getSharedMe, onClearCaches } from "../../../../../prefill-web/src/spa";
import { useCallback, useEffect, useReducer, useRef } from "react";
import { api, ApiError, errorMessage } from "../api";
import { vault } from "../crypto/client";
import { report } from "../report";
import { MAX_FILE_BYTES } from "./files";
import { isContent, type Content, type Entry, type Page } from "./types";

export type Status = "loading" | "ready" | "error";
/** `error` carries a message; `offline` / `waiting` mean writes are queued to retry. */
export type SaveState =
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "waiting"; pending: number; retryAt: number }
  | { kind: "offline" }
  | { kind: "error"; message: string };

const SAVE_DELAY_MS = 600;
const RETRY_MS = 5000;

/**
 * The notebooks and pages of one signed-in, unlocked account.
 *
 * - Everything is decrypted in the worker and held in memory only.
 * - Edits show immediately and are saved a moment later (optimistic).
 * - Each write names the version it started from. If another device got there first the
 *   server says so, and we keep BOTH: the other device's version stays, and ours is saved
 *   as a "conflicted copy" page, so nothing typed is ever thrown away.
 * - A poll and focus/online events pull changes made on other devices.
 */
let warmNotes: { userId: string; entries: Map<string, Entry>; cursor: number } | null = null;
onClearCaches(() => {
  warmNotes = null;
});

export function useNotes(onUsage: (bytes: number) => void) {
  const userId = getSharedMe()?.user.id ?? "";
  // A pull replaces the shared cache. Seed once so that replacement cannot
  // restart the sync effect and cancel pending save timers.
  const warm = useRef(warmNotes && warmNotes.userId === userId ? warmNotes : null).current;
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
  /** Pictures kept in object storage, as data URLs. Held in memory only, so their records stay small. */
  const pixels = useRef(new Map<string, string>());
  const fetching = useRef(new Map<string, Promise<void>>());
  const unfetched = useRef(new Set<string>());
  const cursor = useRef(warm ? warm.cursor : 0);
  const usage = useRef(onUsage);
  usage.current = onUsage;

  const touch = () => bump();
  const reportedOpen = useRef(false);

  const applyRecords = useCallback(async (records: { id: string; version: number; deleted: boolean; ciphertext: string }[], force?: string) => {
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
      const keepLocal = dirty.current.has(r.id) && r.id !== force;
      if (r.deleted) {
        if (keepLocal) continue;
        entries.current.delete(r.id);
        dirty.current.delete(r.id);
        continue;
      }
      const data = byId.get(r.id);
      if ((data as {driveTrash?:number} | undefined)?.driveTrash) { entries.current.delete(r.id); continue; }
      if (!isContent(data) || keepLocal) continue;
      entries.current.set(r.id, { id: r.id, version: r.version, data });
      if (r.id === force) dirty.current.delete(r.id);
    }
  }, []);

  /** Pull everything after the cursor. `force` applies the server's copy even over unsaved edits. */
  const pull = useCallback(async (force?: string) => {
    const uid = getSharedMe()?.user.id ?? "";
    for (;;) {
      const page = await api.listRecords(cursor.current);
      await applyRecords(page.records, force);
      cursor.current = page.next;
      if (uid && (page.records.length > 0 || page.next > 0)) {
        void writeCiphertextCache(uid, "notes", page.next, page.records);
      }
      if (!page.more) break;
    }
    if (uid) warmNotes = { userId: uid, entries: entries.current, cursor: cursor.current };
    touch();
  }, [applyRecords]);

  // ── load, then keep in step with other devices
  useEffect(() => {
    let stopped = false;
    const sync = () => {
      unfetched.current.clear(); // try the pictures that didn't download again
      return pull().catch(() => {});
    };
    (async () => {
      const uid = getSharedMe()?.user.id ?? "";
      let hydrated = !!warm;
      if (!hydrated && uid) {
        const cached = await readCiphertextCache(uid, "notes");
        if (!stopped && cached && (cached.records.length > 0 || cached.cursor > 0)) {
          await applyRecords(cached.records);
          cursor.current = cached.cursor;
          warmNotes = { userId: uid, entries: entries.current, cursor: cursor.current };
          touch();
          setState({ status: "ready" });
          hydrated = true;
        }
      }
      try {
        await pull();
        if (stopped) return;
        setState({ status: "ready" });
        for (const id of pendingBlobs()) void freeStoredBlob(id, usage); // files whose room was not given back last time
      } catch (e) {
        if (!stopped && !hydrated) setState({ status: "error", error: errorMessage(e) });
      }
    })();
    const stopSync = watchVisibleSync(sync);
    return () => {
      stopped = true;
      stopSync();
      retry.current?.clear();
      timers.current.forEach(clearTimeout);
    };
  }, [applyRecords, pull, warm]);

  // ── saving
  const conflict = useCallback(
    async (id: string, mine: Content) => {
      await pull(id); // adopt what the other device saved
      if (mine.type === "page") {
        const copyId = crypto.randomUUID();
        const copy: Page = { ...mine, trash: undefined, title: `${mine.title || "Untitled"} (conflicted copy)`, updated: Date.now() };
        entries.current.set(copyId, { id: copyId, version: 0, data: copy });
        dirty.current.set(copyId, copy);
        touch();
        void flush(copyId);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pull],
  );

  const writeOnce = useCallback(
    async (id: string) => {
      const mine = dirty.current.get(id);
      const entry = entries.current.get(id);
      if (!mine || !entry || retry.current?.enqueueIfCoolingDown(id)) return;
      setState({ save: { kind: "saving" } });
      try {
        const res = await api.putRecord(id, entry.version, await vault.sealRecord(id, mine), ["file","image"].includes(mine.type) ? "file" : ("trash" in mine && mine.trash || "trashed" in mine && mine.trashed) ? "trash" : "record");
        usage.current(res.storage_used_bytes);
        const now = entries.current.get(id);
        if (now) now.version = res.version;
        // Typed more while this was in flight? Keep it dirty and save again.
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
          dirty.current.delete(id);
          retry.current?.drop(id);
          await conflict(id, mine);
          setState({ save: { kind: "saved" } });
        } else if (e instanceof ApiError && e.code === "record_deleted") {
          entries.current.delete(id);
          dirty.current.delete(id);
          retry.current?.drop(id);
          setState({ save: { kind: "saved" } });
        } else if (e instanceof ApiError && isRateLimitError(e)) {
          clearTimeout(timers.current.get(id));
          const { pending, retryAt } = retry.current!.deferAfterRateLimit(id, e.retryAfterMs);
          setState({ save: { kind: "waiting", pending, retryAt } });
        } else if (e instanceof ApiError && e.status !== 0 && e.status < 500) {
          // Refused for good (out of storage, unverified…): keep the text, say why, don't hammer.
          retry.current?.drop(id);
          setState({ save: { kind: "error", message: errorMessage(e) } });
        } else {
          setState({ save: { kind: "offline" } });
          timers.current.set(id, setTimeout(() => void flush(id), RETRY_MS));
        }
      }
      touch();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conflict],
  );
  writeOnceRef.current = writeOnce;

  /** Writes to one record are strictly one after another, so versions never race. */
  function flush(id: string): Promise<void> {
    if (retry.current?.enqueueIfCoolingDown(id)) {
      return Promise.resolve();
    }
    const next = (chains.current.get(id) ?? Promise.resolve()).then(() => writeOnce(id));
    chains.current.set(id, next);
    return next;
  }

  function schedule(id: string) {
    clearTimeout(timers.current.get(id));
    if (retry.current?.enqueueIfCoolingDown(id)) return;
    timers.current.set(id, setTimeout(() => void flush(id), SAVE_DELAY_MS));
  }

  const actions = noteEdits({ entries, dirty, setState, touch, schedule, flush });
  const attachments = noteAttachments({
    entries, dirty, timers, chains, pixels, fetching, unfetched, usage, setState, touch, pull, flush,
  }, actions);
  const { edit, createNotebook, createPage, createCanvas, moveNotebook, duplicatePage, renameNotebook, colorNotebook, editPage } = actions;
  const { remove, createFile, createPdfPage, pdfPageFor, createImage, readPicture } = attachments;

  const { notebooks, pages, images, files, trash, moveToTrash, restore, purge } =
    useNoteCollections({ entries, pixels, fetching, unfetched, reportedOpen, state, readPicture, edit, remove });

  // Unlinked files remain available in Drive.
  return {
    ...state,
    notebooks,
    pages,
    images,
    files,
    createFile,
    createPdfPage,
    pdfPageFor,
    maxFileBytes: MAX_FILE_BYTES,
    createImage,
    readPicture,
    retry: () => {
      setState({ status: "loading" });
      pull().then(
        () => setState({ status: "ready" }),
        (e) => setState({ status: "error", error: errorMessage(e) }),
      );
    },
    createNotebook,
    createPage,
    createCanvas,
    renameNotebook,
    colorNotebook,
    moveNotebook,
    duplicatePage,
    editPage,
    trash,
    moveToTrash,
    restore,
    purge,
    star: (id: string) => edit<Page>(id, (p) => ({ ...p, starred: !p.starred })),
  };
}
