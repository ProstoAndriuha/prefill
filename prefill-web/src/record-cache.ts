/**
 * Encrypted-only IndexedDB cache for server records.
 *
 * E2EE invariant: ONLY the server's opaque ciphertexts and sync metadata
 * (id, version, seq, deleted, ciphertext, cursor) are ever persisted here.
 * Plaintext is NEVER written to IndexedDB.
 *
 * On logout, session end, or account change, the entire cache is wiped.
 */

export type CachedRecord = {
  id: string;
  version: number;
  seq: number;
  deleted: boolean;
  ciphertext: string;
};

export type CachedSource = {
  userId: string;
  source: string;
  cursor: number;
  records: CachedRecord[];
};

const DB_NAME = "prefill-ciphertext-cache";
const STORE_NAME = "sources";
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> | null {
  if (typeof indexedDB === "undefined") return null;
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

const cacheKey = (userId: string, source: string) => `${userId}:${source}`;

/** Read cached ciphertexts and sync cursor for (userId, source), or null if absent/unavailable. */
export async function readCiphertextCache(userId: string, source: string): Promise<CachedSource | null> {
  const dbp = openDb();
  if (!dbp || !userId) return null;
  try {
    const db = await dbp;
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(cacheKey(userId, source));
    return await new Promise<CachedSource | null>((resolve, reject) => {
      tx.oncomplete = () => {
        const val = req.result as CachedSource | undefined;
        if (!val || val.userId !== userId || val.source !== source || !Array.isArray(val.records)) {
          resolve(null);
          return;
        }
        resolve(val);
      };
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return null;
  }
}

/** Merge a batch of incoming server records and a new cursor into the encrypted cache. */
export function mergeCachedRecords(existing: CachedRecord[], incoming: CachedRecord[]): CachedRecord[] {
  const byId = new Map<string, CachedRecord>();
  for (const r of existing) {
    if (!r.deleted) byId.set(r.id, r);
  }
  for (const r of incoming) {
    const prev = byId.get(r.id);
    if (prev && prev.version > r.version) continue;
    if (r.deleted) {
      byId.delete(r.id);
    } else {
      byId.set(r.id, {
        id: r.id,
        version: r.version,
        seq: r.seq,
        deleted: false,
        ciphertext: r.ciphertext,
      });
    }
  }
  return [...byId.values()];
}

/** Persist updated ciphertexts and sync cursor for (userId, source). */
export async function writeCiphertextCache(
  userId: string,
  source: string,
  cursor: number,
  incoming: CachedRecord[],
  replace = false,
): Promise<void> {
  const dbp = openDb();
  if (!dbp || !userId) return;
  try {
    const db = await dbp;
    const key = cacheKey(userId, source);
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const existing = replace
      ? undefined
      : await new Promise<CachedSource | undefined>((resolve, reject) => {
          const req = store.get(key);
          req.onsuccess = () => resolve(req.result as CachedSource | undefined);
          req.onerror = () => reject(req.error);
        });
    const baseRecords = existing && existing.userId === userId ? existing.records : [];
    const nextRecords = mergeCachedRecords(baseRecords, incoming);
    const nextCursor = replace ? cursor : Math.max(existing?.cursor ?? 0, cursor);
    store.put({ userId, source, cursor: nextCursor, records: nextRecords } satisfies CachedSource, key);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    /* IndexedDB may be disabled or quota-full; cache is purely an optimization. */
  }
}

/** Wipe all cached ciphertexts (called on logout, session end, or lock). */
export async function clearCiphertextCache(): Promise<void> {
  const dbp = openDb();
  if (!dbp) return;
  try {
    const db = await dbp;
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    /* Ignore storage errors on cleanup. */
  }
}
