import { watchVisibleSync } from "../../../../../prefill-web/src/visible-sync";
import { readCiphertextCache, writeCiphertextCache } from "../../../../../prefill-web/src/record-cache";
import { getSharedMe, onClearCaches } from "../../../../../prefill-web/src/spa";
import { useCallback, useEffect, useReducer, useRef } from "react";
import { api, ApiError, errorMessage } from "../api";
import { vault } from "../crypto/client";
import { report } from "../report";
import { DEFAULT_PREFS, normalize, type Content, type Entry, type List, type Prefs, type Task } from "./types";
import { PATTERNS, newTask, type Repeat } from "./types";
import { ensureSuccessor, nextOccurrence, reopenOccurrence } from "./recurrence";
import { adoptSections } from "./views";
import { preserveAttachment,fileStore, type FileStore } from "./files";

export type Status = "loading" | "ready" | "error";
/** `offline` means a write is waiting to retry; `error` carries why the server refused it. */
export type SaveState = { kind: "saved" } | { kind: "saving" } | { kind: "offline" } | { kind: "error"; message: string };

const SAVE_DELAY_MS = 400;
const RETRY_MS = 5000;

/** Where records come from and go to. The real one encrypts; the preview one keeps them in this browser. */
export type Backend = {
  pull(since: number): Promise<{ records: { id: string; version: number; deleted: boolean; data: unknown }[]; next: number; more: boolean }>;
  put(id: string, baseVersion: number, data: Content): Promise<{ version: number; storage_used_bytes: number | null }>;
  remove(id: string, baseVersion: number): Promise<{ storage_used_bytes: number | null }>;
  /** Where attached files are kept, or null where files can't be kept. */
  files: FileStore | null;
};

/** The account's records, sealed with its key in the crypto worker before they leave the tab. */
export const encrypted: Backend = {
  async pull(since) {
    const page = await api.listRecords(since);
    const uid = getSharedMe()?.user.id ?? "";
    if (uid && (page.records.length > 0 || page.next > 0)) {
      void writeCiphertextCache(uid, "tasks", page.next, page.records);
    }
    const live = page.records.filter((r) => !r.deleted);
    const opened = live.length ? await vault.openRecords(live.map((r) => ({ id: r.id, ciphertext: r.ciphertext }))) : [];
    const byId = new Map(live.map((r, i) => [r.id, opened[i]]));
    return { records: page.records.map((r) => ({ id: r.id, version: r.version, deleted: r.deleted, data: byId.get(r.id) ?? null })), next: page.next, more: page.more };
  },
  async put(id, base, data) {
    const uid = getSharedMe()?.user.id;
    const ciphertext = await vault.sealRecord(id, data);
    const result = await api.putRecord(id, base, ciphertext);
    // Refresh the encrypted reload snapshot without skipping other devices' changes.
    if (uid && uid === getSharedMe()?.user.id) {
      await writeCiphertextCache(uid, "tasks", 0, [{ id, ciphertext, deleted: false, version: result.version, seq: result.seq }]);
    }
    return result;
  },
  remove: (id, base) => api.deleteRecord(id, base),
  files: fileStore,
};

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
export function useTasks(backend: Backend, onUsage?: (bytes: number) => void) {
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

  const all = [...entries.current.values()];
  const tasks = all.filter((e): e is Entry<Task> => e.data.type === "task");
  const lists = all.filter((e): e is Entry<List> => e.data.type === "list");
  // One prefs record; if two devices each made one before syncing, the oldest id wins.
  const prefsEntry = all.filter((e): e is Entry<Prefs> => e.data.type === "prefs").sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  const prefs = prefsEntry?.data ?? DEFAULT_PREFS;

  return {
    ...state,
    files: backend.files,
    tasks,
    lists,
    prefs,
    setPrefs: (patch: Partial<Prefs>) => {
      if (prefsEntry) change<Prefs>(prefsEntry.id, patch);
      else create({ ...DEFAULT_PREFS, ...patch });
    },
    retry: () => {
      setState({ status: "loading" });
      pull().then(
        () => setState({ status: "ready" }),
        (e) => setState({ status: "error", error: errorMessage(e) }),
      );
    },
    addTask: (fields: Partial<Task> & { title: string }) => create(newTask(fields)),
    editTask: (id: string, patch: Partial<Task>) => change<Task>(id, patch),
    /**
     * Completing stamps the time; undoing clears it. Finishing a repeating task makes the next
     * one, which takes the repeat with it; undoing straight away takes that one back.
     */
    setDone: (id: string, done: boolean) => {
      const t = entries.current.get(id)?.data;
      if (!t || t.type !== "task") return;
      if (done && t.done === null && t.repeat) {
        const copy = nextOccurrence(t);
        if (!copy) {
          change<Task>(id, { done: Date.now() });
          return;
        }
        const plan = { next: "", copy, repeat: t.repeat, generation: t.repeatGeneration };
        successors.current.set(id, plan);
        spawned.current.set(id, plan);
        // The files go on with the next one, so no two tasks share a stored file.
        change<Task>(id, { done: Date.now(), repeat: null, files: [], repeatGeneration: (t.repeatGeneration ?? 0) + 1 });
        return;
      }
      if (done) {
        change<Task>(id, { done: Date.now() });
        return;
      }
      const made = spawned.current.get(id);
      spawned.current.delete(id);
      if (!made) {
        change<Task>(id, { done: null });
        return;
      }
      // An immediate Undo may precede the child acknowledgement.
      void chains.current.get(id)?.then(async () => {
        const patch = reopenOccurrence(made, entries.current.get(made.next)?.data);
        if (patch.repeat && await remove(made.next, made.copy)) change<Task>(id, patch);
        else change<Task>(id, { done: null });
      });
    },
    expireUndo: (id: string) => spawned.current.delete(id),
    removeTask: async (id: string) => { await remove(id); },
    /**
     * Adds what an export file holds, as new records beside what's here: lists by name (an
     * existing list with the same name is reused), then their tasks. Returns how many tasks.
     */
    importAll: (data: { lists: List[]; listIds: string[]; tasks: Task[] }) => {
      const byName = new Map(lists.map((l) => [l.data.name.trim().toLowerCase(), l.id]));
      const byId = new Map(lists.map((l) => [l.id, l.data]));
      const map = new Map<string, string>();
      const sections = new Map<string, Map<string, string>>();
      let order = Math.max(0, ...lists.map((l) => l.data.order));
      data.lists.forEach((l, i) => {
        const name = l.name.trim().toLowerCase();
        const existing = byName.get(name);
        let id: string;
        if (existing !== undefined) {
          id = existing;
          const dest = byId.get(existing);
          const adopted = adoptSections(l.sections ?? [], dest?.sections ?? []);
          if (adopted.sections.length !== (dest?.sections ?? []).length) {
            change<List>(existing, { sections: adopted.sections });
            if (dest) byId.set(existing, { ...dest, sections: adopted.sections });
          }
          sections.set(data.listIds[i], adopted.map);
        } else {
          id = create({ ...l, sections: l.sections ?? [], order: ++order, created: l.created || Date.now() });
          sections.set(data.listIds[i], new Map((l.sections ?? []).map((s) => [s.id, s.id])));
        }
        byName.set(name, id);
        map.set(data.listIds[i], id);
      });
      // Files are kept per account, so an import keeps their names out rather than point at nothing.
      for (const t of data.tasks) {
        const section = t.section ? sections.get(t.list)?.get(t.section) ?? null : null;
        create(newTask({ ...t, list: map.get(t.list) ?? "", section, files: [] }));
      }
      return data.tasks.length;
    },
    addList: (name: string) => {
      const order = Math.max(0, ...lists.map((l) => l.data.order)) + 1;
      return create({ type: "list", name, pattern: lists.length % PATTERNS.length, order, created: Date.now(), sections: [], layout: "list" });
    },
    renameList: (id: string, name: string) => change<List>(id, { name }),
    editList: (id: string, patch: Partial<List>) => change<List>(id, patch),
    /** Copy a list's layout, sections and open tasks into a new list. */
    duplicateList: (id: string) => {
      const src = lists.find((l) => l.id === id);
      if (!src) return "";
      const now = Date.now();
      const order = Math.max(0, ...lists.map((l) => l.data.order)) + 1;
      const sectionIds = new Map(src.data.sections.map((s) => [s.id, crypto.randomUUID()]));
      const copyId = create({
        ...src.data,
        name: src.data.name ? `${src.data.name} copy` : "Untitled list copy",
        order,
        created: now,
        sections: src.data.sections.map((s) => ({ id: sectionIds.get(s.id)!, name: s.name })),
      });
      for (const t of tasks.filter((t) => t.data.list === id && t.data.done === null))
        create(
          newTask({
            ...t.data,
            list: copyId,
            section: t.data.section ? (sectionIds.get(t.data.section) ?? null) : null,
            files: [],
            created: now,
            updated: now,
            done: null,
          }),
        );
      return copyId;
    },
    /** Deleting a list keeps its tasks: they go back to the Inbox. */
    removeList: async (id: string) => {
      for (const t of tasks) if (t.data.list === id) change<Task>(t.id, { list: "" });
      await remove(id);
    },
  };
}

export type Tasks = ReturnType<typeof useTasks>;
