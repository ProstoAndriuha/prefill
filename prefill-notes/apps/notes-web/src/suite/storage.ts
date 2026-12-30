import type { RecordRow } from "./books/model";
import { local } from "./local";
import { vault } from "../crypto/client";
import { api, ApiError, type RemoteRecord, type Written } from "../api";
import { readFile, uploadFile, maxFileBytes, storageInfo } from "../notes/files";
import { readCiphertextCache, writeCiphertextCache } from "../../../../../prefill-web/src/record-cache";
import { getSharedMe, onClearCaches } from "../../../../../prefill-web/src/spa";
import type { Tab } from "./grid";

export const sources = ["drive", "notes", "journal", "tasks"] as const;
export type Source = (typeof sources)[number];
export type Data = {
  type: "docs" | "sheets" | "folder" | "file" | "image";
  name: string;
  created: number;
  updated?: number;
  parent?: string;
  star?: boolean;
  driveTrash?: number;
  body?: string;
  document?: import("@tiptap/react").JSONContent;
  tabs?: Tab[]; // Legacy sparse sheets, read until first edit
  ironcalc?: string; // Native workbook bytes inside the encrypted record
  links?: string[];
  mime?: string;
  data?: string;
  size?: number;
  ext?: boolean;
  /** Folder personality: a product pixel icon and a colour. */
  icon?: string;
  color?: string;
  /** Docs: chosen document style (editorial, academic, business, minimal, typewriter, letter) and optional word goal. */
  docStyle?: string;
  goal?: number;
};
export type Link = { id: string; app: Source | "docs" | "sheets"; name: string };
export type Item = { id: string; version: number; source: Source; data: Data };
export function download(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function request<T>(source: Source, path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch("/" + source + "/api/" + path, {
    method,
    headers: { "x-prefill-app": source, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(out?.error ?? "network", res.status);
  return out;
}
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
/** Why an attachment could not be loaded, so the UI can say what actually went wrong. */
export type AttachmentFailure = { kind: "trash" | "missing" | "offline" | "download" | "decrypt" | "unavailable"; title: string; detail: string; canRetry: boolean };
export class AttachmentError extends Error {
  kind: AttachmentFailure["kind"];
  constructor(kind: AttachmentFailure["kind"], message: string) {
    super(message);
    this.name = "AttachmentError";
    this.kind = kind;
  }
}
export function describeAttachmentError(e: unknown): AttachmentFailure {
  const kind = e instanceof AttachmentError ? e.kind : "unavailable";
  switch (kind) {
    case "trash":
      return { kind, title: "This file is in the Trash", detail: "Restore it from Trash first, then open or download it.", canRetry: false };
    case "missing":
      return { kind, title: "The file isn't on the server", detail: "Its encrypted copy is missing from storage. It may have been removed, or the storage was reset.", canRetry: true };
    case "offline":
      return { kind, title: "Couldn't reach the server", detail: "Check your connection, then try again.", canRetry: true };
    case "download":
      return { kind, title: "Download failed", detail: "The server answered with an error. Try again in a moment.", canRetry: true };
    case "decrypt":
      return { kind, title: "Couldn't decrypt this file", detail: "The key doesn't match the stored copy, or the file is damaged. A fresh download may help.", canRetry: true };
    default:
      return { kind, title: "Preview unavailable", detail: "Something went wrong while loading this file. Try again.", canRetry: true };
  }
}
export const isFile = (item: Item) => ["file", "image"].includes(item.data.type);
export async function bytes({ source, id, data }: Item) {
  if (data.driveTrash) throw new AttachmentError("trash", "Restore this file first.");
  if (!data.ext) {
    try {
      return Uint8Array.from(atob((data.data ?? "").split(",").pop()!), (c) => c.charCodeAt(0));
    } catch {
      throw new AttachmentError("decrypt", "The stored copy of this file could not be read.");
    }
  }
  let url: string;
  try {
    ({ url } = await request<{ url: string }>(source, "blobs/" + id));
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 410)) throw new AttachmentError("missing", "This file is no longer stored on the server.");
    throw new AttachmentError("offline", "Could not reach the server for this file.");
  }
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new AttachmentError("offline", "The download could not reach storage.");
  }
  if (res.status === 404 || res.status === 410) throw new AttachmentError("missing", "The encrypted copy of this file is missing from storage.");
  if (!res.ok) throw new AttachmentError("download", "Storage answered with " + res.status + ".");
  let raw: Uint8Array;
  try {
    raw = new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new AttachmentError("offline", "The download was interrupted.");
  }
  // An empty body when the record expects bytes means the stored copy is gone, not a bad key.
  if (!raw.length && (data.size ?? 0) > 0) throw new AttachmentError("missing", "The stored copy of this file is empty.");
  let plain: Uint8Array | null;
  try {
    plain = await vault.openBlob(id, raw);
  } catch {
    plain = null;
  }
  if (!plain) throw new AttachmentError("decrypt", "Could not decrypt this file.");
  return plain;
}
export async function upload(
  file: File,
  parent: string,
  user: string,
  progress: (s: string, fraction?: number) => void,
  signal?: AbortSignal,
) {
  const id = crypto.randomUUID();
  const limit = await maxFileBytes();
  if (!file.size || file.size > limit) throw Error("Choose a nonempty file up to " + limit / 1024 / 1024 + " MB.");
  const external = (await storageInfo()).enabled;
  const meta = external
    ? { type: "file" as const, ext: true, name: file.name, mime: file.type, size: file.size, data: "" }
    : await readFile(file);
  if (!meta) throw Error("Could not read file");
  const item: Item = { id, source: "drive", version: 0, data: { ...meta, created: Date.now(), parent } };
  if (external && file.size > PART) {
    const key = prefix(user) + id;
    const sealed = await vault.sealBlob(id, new Uint8Array(await file.arrayBuffer()));
    await local.put(key, { id, sealed, metadata: await vault.sealRecord(id, item.data), started: Date.now() });
    try {return await resume(key, progress,signal)}
    catch(error){if(signal?.aborted)await cancelUpload(key);throw error}
  }
  if (external) {
    progress("Uploading " + file.name, 0);
    try{
     await uploadFile(id, file, (f) =>
      progress("Uploading " + file.name + " · " + Math.round(f * 100) + "%", f),signal);
     signal?.throwIfAborted();
    }catch(error){if(signal?.aborted)await api.deleteBlob(id).catch(()=>{});throw error}
    progress("Saving " + file.name);
  }else signal?.throwIfAborted();
  try {
    item.version = (await write(item)).version;
  } catch (e) {
    if (external && e instanceof ApiError && e.status === 413) await api.deleteBlob(id);
    throw e;
  }
  return item;
}

const PART = 8 * 1024 * 1024;
export const prefix = (user: string) => "upload:" + user + ":";
type Pending = { id: string; sealed: Uint8Array; metadata: string; started: number };
export async function resume(key: string, progress: (s: string, fraction?: number) => void, signal?:AbortSignal) {
  const pending = await local.get<Pending>(key);
  if (!pending) throw Error("Upload no longer pending.");
  const { id, sealed, metadata } = pending;
  const [data] = await vault.openRecords([{ id, ciphertext: metadata }]);
  if (!data) throw Error("Cannot unlock pending file.");
  const item: Item = { id, source: "drive", version: 0, data: data as Data };
  const endpoint = "blobs/" + id + "/parts";
  const stateKey = "parts:" + key;
  const saved = await local.get<{ upload: string; tags: string[] }>(stateKey);
  try {
    await api.reserveBlob(id, sealed.length);
    const urls = await request<string[]>("drive", endpoint, "POST", {});
    const upload = urls.length ? new URL(urls[0]).searchParams.get("uploadId") : "";
    const tags = saved?.upload === upload && saved ? saved.tags : [];
    for (let i = tags.length; i < urls.length; i++) {
      progress(
        "Uploading " + item.data.name + " · " + (i + 1) + "/" + urls.length,
        (i + 0.5) / urls.length,
      );
      const res = await fetch(urls[i], { signal, method: "PUT", body: sealed.slice(i * PART, (i + 1) * PART) });
      const tag = res.headers.get("etag");
      if (!res.ok || !tag) throw Error("Upload interrupted. Check your connection and bucket CORS settings.");
      tags.push(tag);
      await local.put(stateKey, { upload, tags });
    }
    signal?.throwIfAborted();
    if (urls.length) await request("drive", endpoint, "POST", { tags });
    await api.commitBlob(id);
  } catch (e) {
    if (!(e instanceof ApiError && e.code === "blob_exists")) throw e;
  }
  try {
    item.version = (await write(item)).version;
  } catch (e) {
    if (!(e instanceof ApiError && e.code === "version_conflict")) throw e;
    const record = await request<RemoteRecord>("drive", "records/" + id);
    const [stored] = await vault.openRecords([record]);
    if (!stored) throw e;
    item.version = record.version;
    item.data = stored as Data;
  }
  await local.remove(key);
  await local.remove(stateKey);
  return item;
}
export async function cancelUpload(key: string) {
  const pending = await local.get<Pending>(key);
  if (pending) {
    try {
      await request("drive", "records/" + pending.id);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
      await api.deleteBlob(pending.id);
    }
  }
  await local.remove(key);
  await local.remove("parts:" + key);
}
