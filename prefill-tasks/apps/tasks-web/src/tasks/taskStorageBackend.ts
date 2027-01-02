import { writeCiphertextCache } from "../../../../../prefill-web/src/record-cache";
import { getSharedMe } from "../../../../../prefill-web/src/spa";
import { api } from "../api";
import { vault } from "../crypto/client";
import { type Content } from "./types";
import { fileStore, type FileStore } from "./files";

export type Status = "loading" | "ready" | "error";
/** `offline` means a write is waiting to retry; `error` carries why the server refused it. */
export type SaveState = { kind: "saved" } | { kind: "saving" } | { kind: "offline" } | { kind: "error"; message: string };

export const SAVE_DELAY_MS = 400;
export const RETRY_MS = 5000;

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
