import type { Me } from "../../api";
import { local } from "../local";

import type { Item } from "../storage";
import type { RecordRow } from "./model";

const profile = "books-offline";
type Wrapped = Pick<Me, "kdf"> & { id: string; wrapped: string };
export async function remember(me: Me) {
  const old = await local.get<Wrapped>(profile);
  if (old && old.id !== me.user.id) await forgetDownloads();
  await local.put(profile, { id: me.user.id, kdf: me.kdf, wrapped: me.keys.wrapped_account_key });
}
// The same password unlock as the online session. No plaintext account details or usable keys on disk.
export async function offlineProfile(): Promise<Me | null> {
  const row = await local.get<Wrapped>(profile);
  if (!row || !(await local.keys("books:" + row.id + ":download:")).length) return null;
  return {
    kdf: row.kdf,
    user: { id: row.id, email: "Offline library", email_verified: true, recovery_key_set: false },
    keys: { wrapped_account_key: row.wrapped, public_key: "", wrapped_private_key: "" },
    plan: { name: "Offline", id: "offline", storage_used_bytes: 0, storage_limit_bytes: 0 },
  };
}
export async function forgetEmptyProfile(id: string) {
  if ((await local.get<Wrapped>(profile))?.id === id && !(await local.keys("books:" + id + ":download:")).length)
    await local.remove(profile);
}
export async function forgetDownloads() {
  const row = await local.get<Wrapped>(profile);
  if (!row) return;
  await local.remove(profile);
  for (const key of await local.keys("books:" + row.id + ":download:")) await local.remove(String(key));
}
export async function snapshot(key: string, item: Item, row?: RecordRow) {
  const id = item.id;
  // File bytes are separately sealed. Never duplicate an inline file in the snapshot.
  const { vault } = await import("../../crypto/client");
  const ciphertext = await vault.sealRecord(id, { item: { ...item, data: { ...item.data, data: "" } }, row });
  await local.put(key + ":meta", { id, ciphertext });
}
export async function restoreSnapshot(key: string) {
  const sealed = await local.get<{ id: string; ciphertext: string }>(key + ":meta");
  if (!sealed) return;
  const { vault } = await import("../../crypto/client");
  return (await vault.openRecords([sealed]))[0] as { item: Item; row?: RecordRow } | null;
}
