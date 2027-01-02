import sodium from "libsodium-wrappers-sumo";
import { dec, open } from "./vault.primitives.ts";

export function openPublicShare(token: string, keyText: string, ciphertext: string): unknown {
  const key = dec(keyText);
  const plain = open(key, `share:${token}`, dec(ciphertext));
  if (!plain) throw new Error("share_key");
  return JSON.parse(sodium.to_string(plain));
}

export function openAccountShare(
  accountKey: Uint8Array,
  wrappedPrivateKey: string,
  publicKey: string,
  wrappedShareKey: string,
  token: string,
  ciphertext: string,
): unknown {
  const privateKey = open(accountKey, "private-key", dec(wrappedPrivateKey));
  if (!privateKey) throw new Error("share_key");
  try {
    const key = sodium.crypto_box_seal_open(dec(wrappedShareKey), dec(publicKey), privateKey);
    const plain = open(key, `share:${token}`, dec(ciphertext));
    if (!plain) throw new Error("share_key");
    return JSON.parse(sodium.to_string(plain));
  } catch {
    throw new Error("share_key");
  } finally {
    sodium.memzero(privateKey);
  }
}

export function readAccountKey(encoded: string, wrappedPrivateKey: string): Uint8Array | null {
  let key: Uint8Array;
  try {
    key = dec(encoded);
  } catch {
    return null;
  }
  const check = key.length === 32 ? open(key, "private-key", dec(wrappedPrivateKey)) : null;
  if (!check) {
    sodium.memzero(key);
    return null;
  }
  sodium.memzero(check);
  return key;
}

export function openRecords(key: Uint8Array, items: { id: string; ciphertext: string }[]): (unknown | null)[] {
  return items.map(({ id, ciphertext }) => {
    const plain = open(key, `record:${id}`, dec(ciphertext));
    if (!plain) return null;
    try {
      return JSON.parse(sodium.to_string(plain));
    } catch {
      return null;
    }
  });
}
