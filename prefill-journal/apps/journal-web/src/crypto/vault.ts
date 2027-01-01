import sodium from "libsodium-wrappers-sumo";
import { DEFAULT_OPS, DEFAULT_MEM_KIB, enc, dec, seal, open, derive, recoveryProof, newPasswordKeys, encodeRecoveryKey, decodeRecoveryKey, BLOB_CHUNK, BLOB_OVERHEAD, type Kdf, type KeyBundle, type PasswordChange, type RecoveryKeyChange, type Recovered, type NewAccount } from "./vaultPrimitives.ts";
export { encodeRecoveryKey, decodeRecoveryKey, BLOB_CHUNK } from "./vaultPrimitives.ts";
export type { Kdf, KeyBundle, PasswordChange, RecoveryKeyChange, Recovered, NewAccount } from "./vaultPrimitives.ts";

export class Vault {
  #accountKey: Uint8Array | null = null;
  #wrapKey: Uint8Array | null = null;
  #recoveryKey: Uint8Array | null = null;

  async ready() {
    await sodium.ready;
  }

  /** Make every key for a new account. The account key stays here, so signing up leaves you unlocked. */
  async createAccount(password: string): Promise<NewAccount> {
    await sodium.ready;
    const kdf: Kdf = {
      salt: enc(sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)),
      opslimit: DEFAULT_OPS,
      memlimit_kib: DEFAULT_MEM_KIB,
    };
    const { authKey, wrapKey } = derive(password, kdf);
    const accountKey = sodium.randombytes_buf(32);
    const recoveryKey = sodium.randombytes_buf(32);
    const pair = sodium.crypto_box_keypair();

    const keys: KeyBundle = {
      wrapped_account_key: enc(seal(wrapKey, "account-key", accountKey)),
      recovery_wrapped_account_key: enc(seal(recoveryKey, "account-key", accountKey)),
      public_key: enc(pair.publicKey),
      wrapped_private_key: enc(seal(accountKey, "private-key", pair.privateKey)),
      recovery_auth_key: recoveryProof(recoveryKey),
    };
    const shown = encodeRecoveryKey(recoveryKey);
    sodium.memzero(wrapKey);
    sodium.memzero(recoveryKey);
    sodium.memzero(pair.privateKey);
    this.#accountKey = accountKey;
    return { authKey: enc(authKey), kdf, keys, recoveryKey: shown };
  }

  /** First half of signing in: derive keys from the password, return the auth key to send. */
  async deriveLogin(password: string, kdf: Kdf): Promise<string> {
    await sodium.ready;
    const { authKey, wrapKey } = derive(password, kdf);
    if (this.#wrapKey) sodium.memzero(this.#wrapKey);
    this.#wrapKey = wrapKey;
    return enc(authKey);
  }

  /** Second half: open the account key with the password-derived key. False means a wrong password. */
  async unlock(wrappedAccountKey: string): Promise<boolean> {
    if (!this.#wrapKey) return false;
    const key = open(this.#wrapKey, "account-key", dec(wrappedAccountKey));
    sodium.memzero(this.#wrapKey);
    this.#wrapKey = null;
    if (!key) return false;
    this.#accountKey = key;
    return true;
  }

  /** Open the account key with the current password, or null if the password is wrong. */
  #openWithPassword(password: string, kdf: Kdf, wrappedAccountKey: string) {
    const { authKey, wrapKey } = derive(password, kdf);
    const accountKey = open(wrapKey, "account-key", dec(wrappedAccountKey));
    sodium.memzero(wrapKey);
    return { authKey, accountKey };
  }

  /**
   * Change the password. Checks the current one by opening the account key with it, then
   * wraps the same account key under keys from the new one. Nothing is re-encrypted.
   */
  async changePassword(current: string, kdf: Kdf, wrappedAccountKey: string, next: string): Promise<PasswordChange | null> {
    await sodium.ready;
    const { authKey: currentAuth, accountKey } = this.#openWithPassword(current, kdf, wrappedAccountKey);
    if (!accountKey) return null;
    const fresh = newPasswordKeys(next);
    const out: PasswordChange = {
      currentAuthKey: enc(currentAuth),
      authKey: enc(fresh.authKey),
      kdf: fresh.kdf,
      wrapped_account_key: enc(seal(fresh.wrapKey, "account-key", accountKey)),
    };
    sodium.memzero(fresh.wrapKey);
    if (this.#accountKey) sodium.memzero(this.#accountKey);
    this.#accountKey = accountKey;
    return out;
  }

  /** Prove the password is right: the auth key the server expects, or null when it is wrong. */
  async authKeyFor(current: string, kdf: Kdf, wrappedAccountKey: string): Promise<string | null> {
    await sodium.ready;
    const { authKey, accountKey } = this.#openWithPassword(current, kdf, wrappedAccountKey);
    if (!accountKey) return null;
    sodium.memzero(accountKey);
    return enc(authKey);
  }

  /** Make a new recovery key (for a lost one). The old one stops working once the server has the new one. */
  async newRecoveryKey(current: string, kdf: Kdf, wrappedAccountKey: string): Promise<RecoveryKeyChange | null> {
    await sodium.ready;
    const { authKey: currentAuth, accountKey } = this.#openWithPassword(current, kdf, wrappedAccountKey);
    if (!accountKey) return null;
    const recoveryKey = sodium.randombytes_buf(32);
    const out: RecoveryKeyChange = {
      currentAuthKey: enc(currentAuth),
      recovery_wrapped_account_key: enc(seal(recoveryKey, "account-key", accountKey)),
      recovery_auth_key: recoveryProof(recoveryKey),
      recoveryKey: encodeRecoveryKey(recoveryKey),
    };
    sodium.memzero(recoveryKey);
    sodium.memzero(accountKey);
    return out;
  }

  /** Recovery, step 1: turn what the user typed into the proof to send. Null if it isn't a recovery key. */
  async beginRecovery(recoveryKeyText: string): Promise<string | null> {
    await sodium.ready;
    const key = decodeRecoveryKey(recoveryKeyText);
    if (!key) return null;
    if (this.#recoveryKey) sodium.memzero(this.#recoveryKey);
    this.#recoveryKey = key;
    return recoveryProof(key);
  }

  /**
   * Recovery, step 2: open the account key with the recovery key, then wrap it under the new
   * password and under a brand-new recovery key. Leaves the vault unlocked. Null if it won't open.
   */
  async finishRecovery(recoveryWrappedAccountKey: string, newPassword: string): Promise<Recovered | null> {
    await sodium.ready;
    if (!this.#recoveryKey) return null;
    const accountKey = open(this.#recoveryKey, "account-key", dec(recoveryWrappedAccountKey));
    sodium.memzero(this.#recoveryKey);
    this.#recoveryKey = null;
    if (!accountKey) return null;

    const fresh = newPasswordKeys(newPassword);
    const nextRecovery = sodium.randombytes_buf(32);
    const out: Recovered = {
      authKey: enc(fresh.authKey),
      kdf: fresh.kdf,
      wrapped_account_key: enc(seal(fresh.wrapKey, "account-key", accountKey)),
      recovery_wrapped_account_key: enc(seal(nextRecovery, "account-key", accountKey)),
      new_recovery_auth_key: recoveryProof(nextRecovery),
      recoveryKey: encodeRecoveryKey(nextRecovery),
    };
    sodium.memzero(fresh.wrapKey);
    sodium.memzero(nextRecovery);
    this.#accountKey = accountKey;
    return out;
  }

  /**
   * Encrypt a record's contents. The record's id is bound in, so the server can't hand back
   * one record's blob as another's; a changed blob or id fails to open.
   */
  async sealRecord(id: string, value: unknown): Promise<string> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    return enc(seal(this.#accountKey, `record:${id}`, sodium.from_string(JSON.stringify(value))));
  }

  /**
   * Encrypt a file for object storage. Cut into 4 MiB pieces, each sealed with its place in the file
   * and whether it is the last bound in, so pieces can't be reordered, dropped or cut off at the end.
   */
  async sealBlob(id: string, bytes: Uint8Array): Promise<Uint8Array> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    const pieces = Math.max(1, Math.ceil(bytes.length / BLOB_CHUNK));
    const out = new Uint8Array(bytes.length + pieces * BLOB_OVERHEAD);
    let at = 0;
    for (let i = 0; i < pieces; i++) {
      const sealed = seal(this.#accountKey, `blob:${id}:${i}:${i === pieces - 1 ? 1 : 0}`, bytes.subarray(i * BLOB_CHUNK, (i + 1) * BLOB_CHUNK));
      out.set(sealed, at);
      at += sealed.length;
    }
    return out;
  }

  /** The reverse of `sealBlob`. Null if any piece is wrong, missing or out of place. */
  async openBlob(id: string, bytes: Uint8Array): Promise<Uint8Array | null> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    const stride = BLOB_CHUNK + BLOB_OVERHEAD;
    const pieces = Math.max(1, Math.ceil(bytes.length / stride));
    const parts: Uint8Array[] = [];
    let total = 0;
    for (let i = 0; i < pieces; i++) {
      const plain = open(this.#accountKey, `blob:${id}:${i}:${i === pieces - 1 ? 1 : 0}`, bytes.subarray(i * stride, (i + 1) * stride));
      if (!plain) return null;
      parts.push(plain);
      total += plain.length;
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  /** Decrypt many records at once (one trip to the worker). A record that won't open comes back as null. */
  async openRecords(items: { id: string; ciphertext: string }[]): Promise<(unknown | null)[]> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    const key = this.#accountKey;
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

  /** Forget everything. */
  lock() {
    if (this.#recoveryKey) sodium.memzero(this.#recoveryKey);
    this.#recoveryKey = null;
    if (this.#accountKey) sodium.memzero(this.#accountKey);
    if (this.#wrapKey) sodium.memzero(this.#wrapKey);
    this.#accountKey = null;
    this.#wrapKey = null;
  }

  isUnlocked() {
    return this.#accountKey !== null;
  }

  /** The unlocked account key, for handing it to another prefill app in this same tab. Null when locked. */
  async handOver(): Promise<string | null> {
    await sodium.ready;
    return this.#accountKey ? enc(this.#accountKey) : null;
  }

  /** Take an account key another prefill app handed over, if it opens this account's wrapped private key. */
  async adoptAccountKey(encoded: string, wrappedPrivateKey: string): Promise<boolean> {
    await sodium.ready;
    let key: Uint8Array;
    try {
      key = dec(encoded);
    } catch {
      return false;
    }
    const check = key.length === 32 ? open(key, "private-key", dec(wrappedPrivateKey)) : null;
    if (!check) {
      sodium.memzero(key);
      return false;
    }
    sodium.memzero(check);
    if (this.#accountKey) sodium.memzero(this.#accountKey);
    this.#accountKey = key;
    return true;
  }
}
