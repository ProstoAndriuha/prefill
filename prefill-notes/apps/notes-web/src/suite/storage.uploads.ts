import { local } from "./local";
import { vault } from "../crypto/client";
import { api, ApiError, type RemoteRecord } from "../api";
import { readFile, uploadFile, maxFileBytes, storageInfo } from "../notes/files";
import { type Item, type Data, request } from "./storage.types.ts";
import { write } from "./storage.catalog.ts";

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
