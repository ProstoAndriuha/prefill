import type { RecordRow } from "./books/model";
import { vault } from "../crypto/client";
import { type RemoteRecord, type Written } from "../api";
import { readCiphertextCache, writeCiphertextCache } from "../../../../../prefill-web/src/record-cache";
import { getSharedMe, onClearCaches } from "../../../../../prefill-web/src/spa";
import { type Source, type Item, type Link, type Data, request, isFile } from "./storage.types.ts";

type DecodedEntry = { id: string; version: number; data: Record<string, unknown> };

type SourceState = {
  userId: string;
  since: number;
  entries: Map<string, DecodedEntry>;
  deleted: Set<string>;
  hydratedFromDb: boolean;
};

const sourceStates = new Map<Source, SourceState>();

const inFlightSync = new Map<Source, Promise<SourceState>>();

onClearCaches(() => {
  sourceStates.clear();
  inFlightSync.clear();
});

function getSourceState(source: Source): SourceState {
  const userId = getSharedMe()?.user.id ?? "";
  const existing = sourceStates.get(source);
  if (existing && existing.userId === userId) return existing;
  const fresh: SourceState = { userId, since: 0, entries: new Map(), deleted: new Set(), hydratedFromDb: false };
  sourceStates.set(source, fresh);
  return fresh;
}

async function applyEncryptedPage(state: SourceState, records: { id: string; version: number; deleted: boolean; ciphertext: string }[]) {
  for (const r of records) {
    if (r.deleted) {
      state.deleted.add(r.id);
      state.entries.delete(r.id);
    }
  }
  const live = records.filter((r) => !r.deleted);
  if (!live.length) return;
  const opened = await vault.openRecords(live);
  opened.forEach((raw, i) => {
    if (!raw) throw Error("Some items could not be unlocked.");
    const r = live[i];
    state.deleted.delete(r.id);
    state.entries.set(r.id, { id: r.id, version: r.version, data: raw as Record<string, unknown> });
  });
}

function buildCatalog(source: Source, state: SourceState) {
  const readings: RecordRow[] = [];
  const names = new Map<string, string>();
  const excluded = new Set<string>(state.deleted);
  const items: Item[] = [];
  const refs = new Map<string, Link[]>();
  const legacy = new Map<string, Item>();

  for (const { id, version, data: raw } of state.entries.values()) {
    if (source === "drive" && (raw as { type?: string }).type === "reading") {
      readings.push({ id, version, data: raw as RecordRow["data"] });
      continue;
    }
    const d = raw as Data & {
      title?: string;
      day?: string;
      files?: { id: string; name: string; size: number; added: number; mime: string }[];
      prints?: { file: string }[];
    };
    names.set(source + "/" + id, source + " / " + (d.name || d.title || d.day || d.type || "Record"));
    if ("fromDrive" in d) {
      excluded.add(id);
      continue;
    }
    if (["file", "image", "docs", "sheets", "folder"].includes(d.type)) {
      if (d.type === "image") {
        d.name ||= "Drawing image " + id.slice(0, 6);
        d.mime ||= d.data?.match(/^data:([^;]+)/)?.[1] || "image/png";
      }
      items.push({ id, version, source, data: d });
    }
    function link(file: string) {
      const name = d.title || d.name || d.day || "Untitled";
      refs.set(file, [...(refs.get(file) ?? []), { id, app: source, name }]);
    }
    if (typeof d.body === "string" && source === "notes")
      for (const m of d.body.matchAll(/(?:::file\[|"(?:blob|file)"\s*:\s*")([a-f\d-]{36})/gi)) link(m[1]);
    d.prints?.forEach((p) => link(p.file));
    d.files?.forEach((f) => {
      link(f.id);
      legacy.set(f.id, {
        id: f.id,
        version: 0,
        source,
        data: { type: "file", name: f.name, size: f.size, created: f.added, mime: f.mime, ext: true, data: "" },
      });
    });
    d.links?.forEach(link);
  }
  for (const item of items) legacy.delete(item.id);
  for (const id of excluded) legacy.delete(id);
  return { items: [...items, ...legacy.values()], refs, names, since: state.since, readings };
}

function buildReadAll(state: SourceState): DecodedEntry[] {
  const out: DecodedEntry[] = [];
  for (const entry of state.entries.values()) {
    if (entry.data && typeof entry.data === "object" && !("fromDrive" in entry.data)) {
      out.push(entry);
    }
  }
  return out;
}

/** Synchronously read already-decoded catalog data for instant initial render on product switch. */
export function peekCatalog(source: Source) {
  const userId = getSharedMe()?.user.id ?? "";
  const state = sourceStates.get(source);
  if (!state || state.userId !== userId || (state.since === 0 && state.entries.size === 0)) return null;
  return buildCatalog(source, state);
}

/** Synchronously read already-decoded records for Home dashboard on instant mount. */
export function peekReadAll(source: Source): DecodedEntry[] | null {
  const userId = getSharedMe()?.user.id ?? "";
  const state = sourceStates.get(source);
  if (!state || state.userId !== userId || (state.since === 0 && state.entries.size === 0)) return null;
  return buildReadAll(state);
}

/** Hydrate a source from the encrypted IndexedDB cache (no network) if available. */
export async function hydrateSourceFromCache(source: Source) {
  const state = getSourceState(source);
  if (state.hydratedFromDb || state.since > 0 || state.entries.size > 0) return buildCatalog(source, state);
  state.hydratedFromDb = true;
  if (!state.userId) return null;
  const cached = await readCiphertextCache(state.userId, source);
  if (!cached || (cached.records.length === 0 && cached.cursor === 0)) return null;
  await applyEncryptedPage(state, cached.records);
  state.since = cached.cursor;
  return buildCatalog(source, state);
}

/** Incrementally sync one source from its last cursor, deduplicating concurrent callers. */
async function syncSource(source: Source): Promise<SourceState> {
  const existing = inFlightSync.get(source);
  if (existing) return existing;
  const task = (async () => {
    const state = getSourceState(source);
    if (!state.hydratedFromDb && state.since === 0 && state.entries.size === 0 && state.userId) {
      state.hydratedFromDb = true;
      const cached = await readCiphertextCache(state.userId, source);
      if (cached && (cached.records.length > 0 || cached.cursor > 0)) {
        await applyEncryptedPage(state, cached.records);
        state.since = cached.cursor;
      }
    }
    let since = state.since;
    for (;;) {
      const page = await request<{ records: RemoteRecord[]; next: number; more: boolean }>(
        source,
        "records?since=" + since + "&limit=200",
      );
      await applyEncryptedPage(state, page.records);
      since = Math.max(since, page.next);
      state.since = since;
      if (state.userId && (page.records.length > 0 || page.next > 0)) {
        void writeCiphertextCache(state.userId, source, since, page.records);
      }
      if (!page.more) break;
    }
    return state;
  })();
  inFlightSync.set(source, task);
  try {
    return await task;
  } finally {
    if (inFlightSync.get(source) === task) inFlightSync.delete(source);
  }
}

export async function catalog(source: Source) {
  const state = await syncSource(source);
  return buildCatalog(source, state);
}

/** Every decrypted record of one source, for the Home dashboard and cross-app lookups. */
export async function readAll(source: Source): Promise<{ id: string; version: number; data: Record<string, unknown> }[]> {
  const state = await syncSource(source);
  return buildReadAll(state);
}

export function checkUpdates(source: Source, since: number) {
  return request<{ records: RemoteRecord[] }>(source, "records?since=" + since + "&limit=1").then(
    (page) => page.records.length > 0,
  );
}

export async function write(item: Item) {
  const { id, source, version, data } = item;
  const ciphertext = await vault.sealRecord(id, data);
  const res = await request<Written>(source, "records/" + id, "PUT", {
    ciphertext,
    base_version: version,
    category: data.driveTrash ? "trash" : isFile(item) ? "file" : "record",
  });
  const state = getSourceState(source);
  state.deleted.delete(id);
  state.entries.set(id, { id, version: res.version, data: data as unknown as Record<string, unknown> });
  if (state.userId) {
    void writeCiphertextCache(state.userId, source, Math.max(state.since, res.seq ?? 0), [
      { id, version: res.version, seq: res.seq ?? 0, deleted: false, ciphertext },
    ]);
  }
  return res;
}

export async function removeReading({ id, version }: RecordRow) {
  await request("drive", "records/" + id + "?base_version=" + version, "DELETE");
  const state = getSourceState("drive");
  state.entries.delete(id);
  state.deleted.add(id);
}

export async function remove(item: Item) {
  const { source, id, version, data } = item;
  if (!version) throw Error("Refresh Drive before deleting this file.");
  await request(source, "records/" + id + "?base_version=" + version, "DELETE");
  const state = getSourceState(source);
  state.entries.delete(id);
  state.deleted.add(id);
  if (data.ext) await request(source, "blobs/" + id, "DELETE");
}
