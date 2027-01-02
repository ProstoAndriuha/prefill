import { type Kdf } from "../../prefill-notes/apps/notes-web/src/crypto/vault.ts";

export type Source = "drive" | "notes" | "journal" | "tasks";

export type Me = {
  user: { id: string; email: string; email_verified: boolean; recovery_key_set: boolean };
  plan: { id: string; name: string; storage_limit_bytes: number; storage_used_bytes: number };
  kdf: Kdf;
  keys: { wrapped_account_key: string; public_key: string; wrapped_private_key: string };
};

export type RemoteRecord = {
  id: string;
  version: number;
  seq: number;
  deleted: boolean;
  ciphertext: string;
};

export type DecryptedRecord<T = Record<string, unknown>> = {
  id: string;
  version: number;
  seq: number;
  data: T;
};

export type Written = {
  version: number;
  seq: number;
  storage_used_bytes: number;
};

export type DeviceSession = {
  id: string;
  device: string;
  created_at: string;
  last_seen_at: string;
  current: boolean;
};

export type ReminderRow = {
  record_id: string;
  fire_at: string;
  snoozed_from?: string | null;
};

export type OwnerShare = {
  id: string;
  item_id: string;
  token: string;
  public: boolean;
  owner_key: string;
  revision: number;
  updated_at: number;
  expires_at: number | null;
  grants: { user_id: string; email: string; created_at: number }[];
};

export const MULTIPART_PART_BYTES = 8 * 1024 * 1024;
export const MAX_INLINE_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_EXTERNAL_FILE_BYTES = 100 * 1024 * 1024;

export function extractSessionCookie(headers: Headers): string | null {
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const cookies = typeof getSetCookie === "function" ? getSetCookie.call(headers) : [headers.get("set-cookie") ?? ""];
  for (const line of cookies) {
    const match = line.match(/(?:^|,\s*)prefill_session=([^;]+)/);
    if (match && match[1]) return match[1];
  }
  return null;
}
