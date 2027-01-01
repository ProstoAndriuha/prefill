/**
 * Key handling for a prefill account. Runs inside a Web Worker (see
 * crypto.worker.ts) so Argon2 never blocks typing and the unlocked account key
 * never exists on the main thread.
 *
 *   password ──Argon2id(salt)──▶ master key ──KDF──▶ auth key   (sent to the server)
 *                                               └──▶ wrap key   (never leaves the browser)
 *
 *   account key (random)  = encrypts everything of the user's
 *     wrapped by the wrap key      → lets the password unlock it
 *     wrapped by the recovery key  → lets the recovery key unlock it
 *   keypair: public key is stored in the clear, private key wrapped by the account key
 */
import sodium from "libsodium-wrappers-sumo";

export type Kdf = { salt: string; opslimit: number; memlimit_kib: number };

export type KeyBundle = {
  wrapped_account_key: string;
  recovery_wrapped_account_key: string;
  public_key: string;
  wrapped_private_key: string;
  /** Proof (not the key itself) that we hold the recovery key. */
  recovery_auth_key: string;
};

/** What the server needs to swap in new password keys and a new recovery key. */
export type PasswordChange = { currentAuthKey: string; authKey: string; kdf: Kdf; wrapped_account_key: string };
export type RecoveryKeyChange = {
  currentAuthKey: string;
  recovery_wrapped_account_key: string;
  recovery_auth_key: string;
  recoveryKey: string;
};
export type Recovered = {
  authKey: string;
  kdf: Kdf;
  wrapped_account_key: string;
  recovery_wrapped_account_key: string;
  new_recovery_auth_key: string;
  /** The replacement recovery key, to show once. */
  recoveryKey: string;
};

export type NewAccount = { authKey: string; kdf: Kdf; keys: KeyBundle; recoveryKey: string };

/** Interactive-plus Argon2id: ~64 MiB, 3 passes. Stored per account so it can be raised later. */
export const DEFAULT_OPS = 3;
export const DEFAULT_MEM_KIB = 65_536;

export const AUTH_CONTEXT = "pfauth01";
export const WRAP_CONTEXT = "pfwrap01";
export const RECOVERY_AUTH_CONTEXT = "pfrecov1";

/** Files are sealed in pieces this big; each piece adds a 24-byte nonce and a 16-byte tag. */
export const BLOB_CHUNK = 4 * 1024 * 1024;
export const BLOB_OVERHEAD = 40;

export const b64 = () => sodium.base64_variants.URLSAFE_NO_PADDING;
export const enc = (bytes: Uint8Array) => sodium.to_base64(bytes, b64());
export const dec = (text: string) => sodium.from_base64(text, b64());

/** Authenticated encryption with the purpose bound in, so a blob can't be swapped for another kind. */
export function seal(key: Uint8Array, purpose: string, plaintext: Uint8Array): Uint8Array {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const ct = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, purpose, null, nonce, key);
  const out = new Uint8Array(nonce.length + ct.length);
  out.set(nonce);
  out.set(ct, nonce.length);
  return out;
}

export function open(key: Uint8Array, purpose: string, blob: Uint8Array): Uint8Array | null {
  const n = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  if (blob.length < n + sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES) return null;
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, blob.subarray(n), purpose, blob.subarray(0, n), key);
  } catch {
    return null;
  }
}

export function derive(password: string, kdf: Kdf): { authKey: Uint8Array; wrapKey: Uint8Array } {
  // NFKC so the same password typed on another device or keyboard derives the same key.
  const master = sodium.crypto_pwhash(
    32,
    password.normalize("NFKC"),
    dec(kdf.salt),
    kdf.opslimit,
    kdf.memlimit_kib * 1024,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
  const authKey = sodium.crypto_kdf_derive_from_key(32, 1, AUTH_CONTEXT, master);
  const wrapKey = sodium.crypto_kdf_derive_from_key(32, 2, WRAP_CONTEXT, master);
  sodium.memzero(master);
  return { authKey, wrapKey };
}

/** What we send to prove we hold the recovery key: a subkey, so the key itself never leaves. */
export function recoveryProof(recoveryKey: Uint8Array): string {
  return enc(sodium.crypto_kdf_derive_from_key(32, 3, RECOVERY_AUTH_CONTEXT, recoveryKey));
}

/** New password keys: a fresh salt and the keys derived from it. */
export function newPasswordKeys(password: string): { kdf: Kdf; authKey: Uint8Array; wrapKey: Uint8Array } {
  const kdf: Kdf = {
    salt: enc(sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)),
    opslimit: DEFAULT_OPS,
    memlimit_kib: DEFAULT_MEM_KIB,
  };
  return { kdf, ...derive(password, kdf) };
}

// Crockford base32: no I, L, O, U, so a recovery key survives being read aloud or copied by hand.
export const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function encodeRecoveryKey(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join("-");
}

export function decodeRecoveryKey(text: string): Uint8Array | null {
  const clean = text.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== 52) return null;
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return out.length === 32 ? new Uint8Array(out) : null;
}
