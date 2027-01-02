import { useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, ApiError, errorMessage } from "../api";
import { vault } from "../crypto/client";
import { local } from "./local";
import { AttachmentError, describeAttachmentError, download, write, type Data, type Item } from "./storage";

export const message = (e: unknown) =>
  e instanceof ApiError ? errorMessage(e) : e instanceof Error ? e.message : "Please try again.";

type Options = {
  userId: string;
  generation: RefObject<number>;
  itemsRef: RefObject<Item[]>;
  list: Dispatch<SetStateAction<Item[]>>;
  say: (text: string) => void;
  fail: (text: string) => void;
  onUsage: (bytes: number) => void;
  open: (id: string) => void;
  show: (view: string) => void;
  askConfirm: (message: string, label?: string) => Promise<boolean>;
};

export function useSuitePersistence({ userId, generation, itemsRef, list, say, fail, onUsage, open, show, askConfirm }: Options) {
  const pending = useRef<Item | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef(0);
  const key = "prefill-draft-" + userId + "-";

  function replace(item: Item) {
    generation.current++;
    list((old) => [item, ...old.filter((i) => i.id !== item.id)]);
  }
  function act(fn: () => Promise<unknown>) {
    fail("");
    void fn().catch((e) => {
      if (e instanceof AttachmentError) {
        const f = describeAttachmentError(e);
        fail(f.title + ". " + f.detail);
      } else fail(message(e));
      say("");
    });
  }
  async function usage() {
    const latest = await api.me();
    if (latest) onUsage(latest.plan.storage_used_bytes);
  }
  async function edit(item: Item) {
    if (item.data.driveTrash) return;
    const raw = await local.get<string>(key + item.id).catch(() => undefined);
    open(item.id);
    show("My files");
    history.replaceState(null, "", "#" + item.id);
    if (raw) {
      const [draft] = await vault.openRecords([{ id: item.id, ciphertext: raw }]);
      const saved = draft as { data: Data; version: number } | null;
      if (saved && (await askConfirm("Recover the unsaved local draft?", "Recover"))) {
        if (saved.version !== item.version) {
          download("unsaved-draft.json", new Blob([JSON.stringify(saved.data)]));
          fail("Another device saved changes. Your draft was exported separately.");
          return;
        }
        change(item, saved.data);
      } else if (saved) await local.remove(key + item.id);
    }
  }
  function change(item: Item, data: Data) {
    const next = { ...item, data: { ...data, updated: Date.now() } };
    pending.current = next;
    replace(next);
    say("Saving…");
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => act(flush), 550);
  }
  async function flush(): Promise<void> {
    if (saving.current) {
      await saving.current;
      if (pending.current) return flush();
      return;
    }
    if (!pending.current) return;
    saving.current = (async () => {
      while (pending.current) {
        const item = pending.current;
        const cipher = await vault.sealRecord(item.id, { version: item.version, data: item.data });
        try {
          await local.put(key + item.id, cipher);
        } catch {
          /* Keep the tab open until the remote write succeeds. */
        }
        const result = await write(item);
        if (result.storage_used_bytes != null) onUsage(result.storage_used_bytes);
        else void usage();
        await local.remove(key + item.id).catch(() => {});
        if (pending.current === item) {
          pending.current = null;
          replace({ ...item, version: result.version });
        } else {
          pending.current = { ...pending.current, version: result.version };
          replace(pending.current);
        }
      }
      say("Saved");
      fail("");
    })();
    try {
      await saving.current;
    } finally {
      saving.current = null;
    }
  }
  async function save(item: Item) {
    const prev = itemsRef.current.find((x) => x.id === item.id);
    // Apply optimistically so the UI responds immediately without waiting on the network.
    replace(item);
    try {
      const result = await write(item);
      if (result.storage_used_bytes != null) onUsage(result.storage_used_bytes);
      else void usage();
      const next = { ...item, version: result.version };
      if (pending.current?.id === item.id) {
        pending.current = { ...pending.current, version: result.version };
        replace(pending.current);
      } else {
        replace(next);
      }
      return next;
    } catch (e) {
      // Roll back optimistic state if the write failed.
      generation.current++;
      if (prev) list((old) => old.map((x) => (x.id === item.id ? prev : x)));
      else list((old) => old.filter((x) => x.id !== item.id));
      throw e;
    }
  }
  async function saveMany(targets: Item[]) {
    if (!targets.length) return;
    const prevById = new Map<string, Item | undefined>();
    const nextById = new Map<string, Item>();
    for (const item of targets) {
      prevById.set(item.id, itemsRef.current.find((x) => x.id === item.id));
      nextById.set(item.id, item);
    }
    // Single optimistic state update for the entire batch.
    generation.current++;
    list((old) => {
      const updated = old.map((x) => nextById.get(x.id) ?? x);
      const existingIds = new Set(old.map((x) => x.id));
      const added = targets.filter((t) => !existingIds.has(t.id));
      return added.length ? [...added, ...updated] : updated;
    });
    const CONCURRENCY = 6;
    let firstError: unknown = null;
    let lastUsage: number | null = null;
    const versions = new Map<string, number>();
    const failedIds = new Set<string>();
    let idx = 0;
    const worker = async () => {
      while (idx < targets.length) {
        const item = targets[idx++];
        try {
          const result = await write(item);
          versions.set(item.id, result.version);
          if (result.storage_used_bytes != null) lastUsage = result.storage_used_bytes;
        } catch (e) {
          failedIds.add(item.id);
          if (!firstError) firstError = e;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));
    if (lastUsage != null) onUsage(lastUsage);
    else if (versions.size) void usage();
    generation.current++;
    list((old) =>
      old
        .map((x) => {
          if (failedIds.has(x.id)) return prevById.get(x.id) ?? null;
          const v = versions.get(x.id);
          return v != null ? { ...x, version: v } : x;
        })
        .filter((x): x is Item => x !== null),
    );
    if (firstError) throw firstError;
  }
  return { pending, saving, timer, key, replace, act, usage, edit, change, flush, save, saveMany };
}
