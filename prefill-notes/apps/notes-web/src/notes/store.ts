import { watchVisibleSync } from "../../../../../prefill-web/src/visible-sync";
import { isRateLimitError, WriteRetryCoordinator } from "../../../../../prefill-web/src/write-retry";
import { readCiphertextCache, writeCiphertextCache } from "../../../../../prefill-web/src/record-cache";
import { getSharedMe, onClearCaches } from "../../../../../prefill-web/src/spa";
import {reference} from "../DrivePicker";
import { retention, trashGroups } from "./tree";
import { emptyDoc, serialize } from "./draw";
import { useCallback, useEffect, useReducer, useRef } from "react";
import { api, ApiError, errorMessage } from "../api";
import { vault } from "../crypto/client";
import { report } from "../report";
import { fileBytes, MAX_FILE_BYTES, maxFileBytes, parsePdf, readFile, serializePdf, storageInfo, uploadFile } from "./files";
import { isContent, isFile, isNotebook, isPage, isPicture, type Content, type Entry, type Notebook, type Page, type Picture } from "./types";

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
const PENDING_BLOBS = "prefill-notes-blobs-to-free";
const pendingBlobs = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(PENDING_BLOBS) ?? "[]");
  } catch {
    return [];
  }
};
const remember = (id: string) => localStorage.setItem(PENDING_BLOBS, JSON.stringify([...new Set([...pendingBlobs(), id])]));
const forget = (id: string) => localStorage.setItem(PENDING_BLOBS, JSON.stringify(pendingBlobs().filter((x) => x !== id)));

let warmNotes: { userId: string; entries: Map<string, Entry>; cursor: number } | null = null;
onClearCaches(() => {
  warmNotes = null;
});

export function useNotes(onUsage: (bytes: number) => void) {
  const userId = getSharedMe()?.user.id ?? "";
  const warm = warmNotes && warmNotes.userId === userId ? warmNotes : null;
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
        for (const id of pendingBlobs()) void freeBlob(id); // files whose room was not given back last time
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

  /** A folder, at the top level or inside another folder. */
  const createNotebook = (name: string, parent: string | null = null) =>
    create({ type: "notebook", name, cover: 0, created: Date.now(), parent });
  /** A page in a folder, or at the top level when `notebook` is "". */
  const createPage = (notebook: string, title = "", body = "", kind?: "canvas" | "pdf") =>
    create({ type: "page", notebook, title, body, ...(kind ? { kind } : {}), created: Date.now(), updated: Date.now() });
  /** An empty drawing page. */
  const createCanvas = (notebook: string, title = "") => createPage(notebook, title, serialize(emptyDoc()), "canvas");
  const moveNotebook = (id: string, parent: string | null) => edit<Notebook>(id, (n) => ({ ...n, parent }));
  const duplicatePage = (id: string): string | null => {
    const e = entries.current.get(id);
    return e && e.data.type === "page" ? createPage(e.data.notebook, `${e.data.title || "Untitled"} copy`, e.data.body, e.data.kind) : null;
  };

  const renameNotebook = (id: string, name: string) => edit<Notebook>(id, (n) => ({ ...n, name }));
  const colorNotebook = (id: string, color?: string) => edit<Notebook>(id, (n) => ({ ...n, color }));
  const editPage = (id: string, patch: Partial<Pick<Page, "title" | "body" | "notebook" | "starred" | "icon" | "paper" | "font">>) =>
    edit<Page>(id, (p) => ({ ...p, ...patch, updated: Date.now() }));

  /** Delete records (a page, or a notebook and its pages). Never-saved ones just disappear. */
  async function remove(ids: string[], group?: string) {
    for (const id of ids) {
      clearTimeout(timers.current.get(id));
      await chains.current.get(id); // let an in-flight save land first, so the version is right
      const entry = entries.current.get(id);
      if (!entry) continue;
      if (group && (!(isPage(entry) || isNotebook(entry)) || entry.data.trash?.group !== group)) continue;
      if (group && dirty.current.has(id)) {
        await flush(id);
        if (dirty.current.has(id) || entries.current.get(id) !== entry || !(isPage(entry) || isNotebook(entry)) || entry.data.trash?.group !== group) continue;
      }
      // Keep attachments referenced until the server confirms the page deletion.
      try {
        if (entry.version) usage.current((await api.deleteRecord(id, entry.version)).storage_used_bytes);
        if (entries.current.get(id) !== entry) continue;
        dirty.current.delete(id);
        entries.current.delete(id);
        touch();
        if ((isFile(entry) || isPicture(entry)) && entry.data.ext) void freeBlob(id);
      } catch (e) {
        setState({ save: { kind: "error", message: errorMessage(e) } });
        await pull().catch(() => {});
        return;
      }
    }
  }

  /** Give a deleted file's room back. If the bucket can't be reached it is remembered and retried. */
  async function freeBlob(id: string) {
    try {
      await api.deleteBlob(id);
      usage.current((await api.me())?.plan.storage_used_bytes ?? 0);
      forget(id);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) remember(id);
    }
  }

  /**
   * Encrypt a file and put it in object storage. False when that was refused or failed, with the
   * reason shown in the status bar.
   */
  async function toBucket(id: string, f: File): Promise<boolean> {
    try {
      await uploadFile(id, f);
    } catch (e) {
      void api.deleteBlob(id).catch(() => {}); // free the reserved room if the upload half-happened
      // A refusal (out of room, too big) is the person's to fix; anything else is ours.
      if (!(e instanceof ApiError && e.status < 500)) void report("upload", e, { size: f.size > 50 << 20 ? ">50MB" : f.size > 10 << 20 ? ">10MB" : "<=10MB" });
      setState({ save: { kind: "error", message: errorMessage(e) } });
      return false;
    }
    usage.current((await api.me().catch(() => null))?.plan.storage_used_bytes ?? 0);
    return true;
  }

  /** Whether files go to object storage. Null, with the reason shown, when the server can't be asked. */
  async function usesBucket(): Promise<boolean | null> {
    try {
      return (await storageInfo()).enabled;
    } catch (e) {
      setState({ save: { kind: "error", message: errorMessage(e) } });
      return null;
    }
  }

  /** Store an image's pixels as their own record; the drawing refers to it by id. */
  async function createImage(dataUrl: string): Promise<string | null> {
    const external = await usesBucket();
    if (external === null) return null;
    if (!external) return create({ type: "image", data: dataUrl, created: Date.now() });
    const mime = dataUrl.slice("data:".length, dataUrl.indexOf(";"));
    const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
    const id = crypto.randomUUID();
    if (!(await toBucket(id, new File([bytes], "picture", { type: mime })))) return null;
    pixels.current.set(id, dataUrl);
    return create({ type: "image", data: "", ext: true, mime, created: Date.now() }, id);
  }

  /** Join any background read. An explicit export can retry a previous failure. */
  async function readPicture(id: string) {
    const entry = entries.current.get(id);
    if (!entry || !isPicture(entry)) return;
    if (!entry.data.ext) return entry.data.data;
    if (!pixels.current.has(id)) {
      if (!fetching.current.has(id)) fetching.current.set(id, loadPicture(id, entry.data));
      await fetching.current.get(id);
    }
    return pixels.current.get(id);
  }

  /** Download a stored picture and keep it as a data URL, which drawings and their exports embed. */
  async function loadPicture(id: string, picture: Picture) {
    try {
      const bytes = await fileBytes(id, { type: "file", name: "picture", mime: picture.mime ?? "image/webp", size: 0, data: "", ext: true, created: picture.created });
      const url = await new Promise<string>((ok, bad) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result));
        r.onerror = () => bad(r.error);
        r.readAsDataURL(new Blob([bytes as BlobPart], { type: picture.mime ?? "image/webp" }));
      });
      unfetched.current.delete(id);
      pixels.current.set(id, url);
      touch();
    } catch {
      unfetched.current.add(id);
    } finally {
      fetching.current.delete(id);
    }
  }

  /** A file's bytes as a record of their own. Null when it is empty or over the size ceiling. */
  async function createFile(f: File): Promise<string | null> {
    const link=reference(f)
    if(link) {
      if(!entries.current.has(link.id))create(link.meta,link.id)
      return link.id
    }
    const external = await usesBucket();
    if (external === null || f.size === 0 || f.size > (await maxFileBytes())) return null;
    // Files go to object storage, encrypted here first; the record only points at them.
    if (external) {
      const id = crypto.randomUUID();
      if (!(await toBucket(id, f))) return null;
      return create({ type: "file", name: f.name || "file", mime: f.type || "application/octet-stream", size: f.size, data: "", ext: true, created: Date.now() }, id);
    }
    const rec = await readFile(f);
    return rec ? create({ ...rec, created: Date.now() }) : null;
  }

  /** A PDF as a reader page: the bytes are one record, the page holds the marks. */
  async function createPdfPage(f: File, notebook = ""): Promise<string | null> {
    const file = await createFile(f);
    if (!file) return null;
    return createPage(notebook, f.name.replace(/\.pdf$/i, ""), serializePdf({ v: 1, file, marks: [] }), "pdf");
  }

  /** The reader page for a file already stored, made on first use. */
  const pdfPageFor = (file: string, title: string): string => {
    const have = [...entries.current.values()].filter(isPage).find((p) => !p.data.trash && p.data.kind === "pdf" && parsePdf(p.data.body).file === file);
    return have ? have.id : createPage("", title.replace(/\.pdf$/i, ""), serializePdf({ v: 1, file, marks: [] }), "pdf");
  };

  const all = [...entries.current.values()];
  const allPages = all.filter(isPage);
  const folders = all.filter(isNotebook);
  const trash = trashGroups([...folders, ...allPages]);
  const notebooks = folders.filter((e) => !e.data.trash).sort((a, b) => a.data.created - b.data.created);
  const pages = allPages.filter((e) => !e.data.trash);
  function moveToTrash(ids: string[], name: string) {
    const mark = { group: crypto.randomUUID(), at: Date.now(), name };
    for (const id of ids) edit<Page | Notebook>(id, (data) => ({ ...data, trash: mark }));
    return mark.group;
  }
  function restore(group: string) {
    for (const { id, data } of entries.current.values()) {
      if ((data.type === "page" || data.type === "notebook") && data.trash?.group === group)
        edit<Page | Notebook>(id, (item) => ({ ...item, trash: undefined }));
    }
  }
  function purge(group: string) {
    const ids = [...entries.current.values()]
      .filter(({ data }) => (data.type === "page" || data.type === "notebook") && data.trash?.group === group)
      .map((e) => e.id);
    return remove(ids, group);
  }
  // Expire on a successful sync. Only delete records that still have this exact trash mark.
  const expired =
    state.status === "ready" && !reportedOpen.current
      ? trash
          .filter((g) => Date.now() - g.at >= retention)
          .map((g) => g.id)
          .join(",")
      : "";
  useEffect(() => {
    if (expired) for (const group of expired.split(",")) void purge(group);
  }, [expired]);
  const images = new Map(all.filter(isPicture).map((e) => [e.id, e.data.ext ? { ...e, data: { ...e.data, data: pixels.current.get(e.id) ?? "" } } : e]));
  const files = new Map(all.filter(isFile).map((e) => [e.id, e]));

  useEffect(() => {
    for (const e of entries.current.values()) {
      if (isPicture(e) && e.data.ext && !pixels.current.has(e.id) && !fetching.current.has(e.id) && !unfetched.current.has(e.id)) void readPicture(e.id);
    }
  });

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
