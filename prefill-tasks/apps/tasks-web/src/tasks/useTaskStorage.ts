import { watchVisibleSync } from "../../../../../prefill-web/src/visible-sync";
import { readCiphertextCache } from "../../../../../prefill-web/src/record-cache";
import { getSharedMe, onClearCaches } from "../../../../../prefill-web/src/spa";
import { useCallback, useEffect, useReducer, useRef } from "react";
import { ApiError, errorMessage } from "../api";
import { vault } from "../crypto/client";
import { report } from "../report";
import { normalize, type Content, type Entry, type Task } from "./types";
import { type Repeat } from "./types";
import { ensureSuccessor } from "./recurrence";
import { preserveAttachment } from "./files";

import { type Status, type SaveState, type Backend, encrypted, SAVE_DELAY_MS, RETRY_MS } from "./taskStorageBackend";
export { type Status, type SaveState, type Backend, encrypted } from "./taskStorageBackend";

let warmTasks: { userId: string; entries: Map<string, Entry>; cursor: number } | null = null;
onClearCaches(() => {
  warmTasks = null;
});

/**
 * The lists and tasks of one signed-in, unlocked account.
 *
 * - Everything is decrypted in the worker and held in memory only.
 * - A change shows at once and is saved a moment later.
 * - Each write names the version it started from. When another device saved first, its
 *   version is taken and only the fields changed here are put back on top: completing a task
 *   on the phone while renaming it on the laptop keeps both.
 * - A poll, and coming back to the tab or online, pull what other devices changed.
 */
export function useTaskStorage(backend: Backend, onUsage?: (bytes: number) => void) {
  const userId = backend === encrypted ? (getSharedMe()?.user.id ?? "") : "";
  // Only seed on mount. Each pull replaces warmTasks, which must not restart
  // the sync effect and cancel pending saves.
  const warm = useRef(backend === encrypted && warmTasks && warmTasks.userId === userId ? warmTasks : null).current;
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [state, setState] = useReducer(
    (s: { status: Status; save: SaveState; error: string | null }, patch: Partial<{ status: Status; save: SaveState; error: string | null }>) => ({ ...s, ...patch }),
    { status: (warm ? "ready" : "loading") as Status, save: { kind: "saved" } as SaveState, error: null },
  );

  const entries = useRef(warm ? warm.entries : new Map<string, Entry>());
  /** Per record, the fields changed here and not yet confirmed by the server. */
  const dirty = useRef(new Map<string, Partial<Content>>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const chains = useRef(new Map<string, Promise<void>>());
  const cursor = useRef(warm ? warm.cursor : 0);
  /** The next copy each just-finished repeating task made, so Undo can take it back. */
  // Kept until the child is confirmed, independent of the short Undo timer.
  type Occurrence = { next: string; copy: Task; repeat: Repeat; generation?: number };
  const successors = useRef(new Map<string, Occurrence>());
  const spawned = useRef(new Map<string, Occurrence>());
  const usage = useRef(onUsage);
  usage.current = onUsage;
  const reportedOpen = useRef(false);
  const touch = () => bump();
  const used = (bytes: number | null) => bytes !== null && usage.current?.(bytes);

  const pull = useCallback(async () => {
    for (;;) {
      const page = await backend.pull(cursor.current);
      let unreadable = 0;
      for (const r of page.records) {
        const pending = dirty.current.get(r.id);
        if (r.deleted) {
          entries.current.delete(r.id);
          dirty.current.delete(r.id);
          continue;
        }
        // Left over from agent access, which was removed. Not something to warn about.
        if (["agent","file"].includes(String((r.data as { type?: unknown } | null)?.type))) continue;
        const data = normalize(r.data);
        if (!data) {
          unreadable++;
          continue;
        }
        const mine = entries.current.get(r.id);
        if (mine && mine.version >= r.version) continue; // our own write coming back
        // Their version, with anything changed here and not yet saved put back on top.
        entries.current.set(r.id, { id: r.id, version: r.version, data: pending ? ({ ...data, ...pending } as Content) : data });
      }
      if (unreadable && !reportedOpen.current) {
        // Only the count is sent, never anything about the records.
        reportedOpen.current = true;
        void report("sync", new Error("records did not open"), { count: String(unreadable) });
      }
      cursor.current = page.next;
      if (!page.more) break;
    }
    const uid = backend === encrypted ? (getSharedMe()?.user.id ?? "") : "";
    if (uid) warmTasks = { userId: uid, entries: entries.current, cursor: cursor.current };
    touch();
  }, [backend]);

  useEffect(() => {
    let stopped = false;
    const sync = () => pull().catch(() => {});
    (async () => {
      const uid = backend === encrypted ? (getSharedMe()?.user.id ?? "") : "";
      let hydrated = !!warm;
      if (!hydrated && uid) {
        const cached = await readCiphertextCache(uid, "tasks");
        if (!stopped && cached && (cached.records.length > 0 || cached.cursor > 0)) {
          const live = cached.records.filter((r) => !r.deleted);
          const opened = live.length ? await vault.openRecords(live.map((r) => ({ id: r.id, ciphertext: r.ciphertext }))) : [];
          live.forEach((r, i) => {
            const raw = opened[i];
            if (["agent", "file"].includes(String((raw as { type?: unknown } | null)?.type))) return;
            const data = normalize(raw);
            if (data) entries.current.set(r.id, { id: r.id, version: r.version, data });
          });
          cursor.current = cached.cursor;
          warmTasks = { userId: uid, entries: entries.current, cursor: cursor.current };
          touch();
          setState({ status: "ready" });
          hydrated = true;
        }
      }
      try {
        await pull();
        if (!stopped) setState({ status: "ready" });
      } catch (e) {
        if (!stopped && !hydrated) setState({ status: "error", error: errorMessage(e) });
      }
    })();
    const stopSync = watchVisibleSync(sync);
    return () => {
      stopped = true;
      stopSync();
      timers.current.forEach(clearTimeout);
    };
  }, [backend, pull, warm]);

  // Encryption and network writes may still be pending when the user reloads.
  const pending = state.save.kind !== "saved";
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirty.current.size) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);

  const writeOnce = useCallback(
    async (id: string) => {
      const patch = dirty.current.get(id);
      const entry = entries.current.get(id);
      if (!patch || !entry) return;
      const sent = entry.data;
      setState({ save: { kind: "saving" } });
      try {
        const plan = successors.current.get(id);
        if (plan) {
          const { id: next, saved } = await ensureSuccessor(id, plan.generation, next =>
            backend.put(next, 0, plan.copy));
          if (saved) {
            used(saved.storage_used_bytes);
            const existing = entries.current.get(next);
            if (!existing || existing.version < saved.version) {
              entries.current.set(next, { id: next, version: saved.version, data: plan.copy });
            }
            plan.next = next;
          } else {
            // A previous attempt or another client owns the existing child.
            spawned.current.delete(id);
            await pull();
          }
          successors.current.delete(id);
          touch();
        }
        const res = await backend.put(id, entry.version, sent);
        used(res.storage_used_bytes);
        const now = entries.current.get(id);
        if (now) now.version = res.version;
        // Changed again while this was in flight? Keep those fields pending and save again.
        if (dirty.current.get(id) === patch) dirty.current.delete(id);
        else schedule(id);
        setState({ save: dirty.current.size ? { kind: "saving" } : { kind: "saved" } });
      } catch (e) {
        if (successors.current.has(id) && e instanceof ApiError && e.code === "record_deleted") {
          // A child tombstone is not a deletion of the parent.
          setState({ save: { kind: "error", message: errorMessage(e) } });
        } else if (e instanceof ApiError && e.code === "version_conflict") {
          // Another device saved first: take theirs, keep our changed fields, try again.
          await pull().catch(() => {});
          if (entries.current.has(id)) void flush(id);
          else dirty.current.delete(id);
        } else if (e instanceof ApiError && e.code === "record_deleted") {
          entries.current.delete(id);
          dirty.current.delete(id);
          setState({ save: dirty.current.size ? { kind: "saving" } : { kind: "saved" } });
        } else if (e instanceof ApiError && e.status !== 0 && e.status < 500) {
          // Refused for good (out of storage, unverified…): keep the change here, say why.
          setState({ save: { kind: "error", message: errorMessage(e) } });
        } else {
          setState({ save: { kind: "offline" } });
          timers.current.set(id, setTimeout(() => void flush(id), RETRY_MS));
        }
      }
      touch();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backend, pull],
  );

  /** Writes to one record go one after another, so versions never race. */
  function flush(id: string): Promise<void> {
    const next = (chains.current.get(id) ?? Promise.resolve()).then(() => writeOnce(id));
    chains.current.set(id, next);
    return next;
  }

  function schedule(id: string) {
    clearTimeout(timers.current.get(id));
    timers.current.set(id, setTimeout(() => void flush(id), SAVE_DELAY_MS));
  }

  function change<T extends Content>(id: string, patch: Partial<T>) {
    const entry = entries.current.get(id);
    if (!entry) return;
    const previous = entry.data;
    const stamp = entry.data.type === "task" ? { updated: Date.now() } : {};
    const full = { ...patch, ...stamp } as Partial<Content>;
    entry.data = { ...entry.data, ...full } as Content;
    dirty.current.set(id, { ...dirty.current.get(id), ...full });
    setState({ save: { kind: "saving" } });
    touch();
    // Checkbox clicks are discrete actions. Keep typing debounced.
    const edits = patch as Partial<Task>;
    if (entry.data.type === "task" && (edits.done !== undefined ||
        edits.subtasks?.some((sub, i) => {
          const old = previous.type === "task" && previous.subtasks[i];
          return old && old.id === sub.id && old.done !== sub.done;
        }))) {
      clearTimeout(timers.current.get(id));
      void flush(id);
    } else schedule(id);
  }

  function create(data: Content, id: string = crypto.randomUUID()): string {
    entries.current.set(id, { id, version: 0, data });
    dirty.current.set(id, { ...data });
    setState({ save: { kind: "saving" } });
    touch();
    void flush(id);
    return id;
  }

  async function remove(id: string, expected?: Task) {
    clearTimeout(timers.current.get(id));
    await chains.current.get(id); // let a save in flight land first, so the version is right
    const entry = entries.current.get(id);
    if(backend===encrypted&&entry?.data.type==="task"){
      try{for(const f of entry.data.files)await preserveAttachment(f)}
      catch(e){setState({save:{kind:"error",message:errorMessage(e)}});return false}
    }
    // A save or attachment lookup may have given another edit time to arrive.
    if (expected && entries.current.get(id)?.data !== expected) return false;
    entries.current.delete(id);
    dirty.current.delete(id);
    touch();
    if (!entry || entry.version === 0) return true;
    try {
      used((await backend.remove(id, entry.version)).storage_used_bytes);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === "version_conflict") {
        // Changed on another device since: bring it back rather than delete something unseen.
        cursor.current = 0;
      } else {
        setState({ save: { kind: "error", message: errorMessage(e) } });
      }
      await pull().catch(() => {});
      return false;
    }
  }


  return {
    state,
    setState,
    entries,
    chains,
    successors,
    spawned,
    pull,
    change,
    create,
    remove,
  };
}
