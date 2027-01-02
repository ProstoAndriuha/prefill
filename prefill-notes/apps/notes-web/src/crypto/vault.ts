import { openPublicShare, openAccountShare, readAccountKey, openRecords } from "./vault.sharing.ts";
import sodium from "libsodium-wrappers-sumo";
import { DEFAULT_OPS, DEFAULT_MEM_KIB, enc, dec, seal, open, derive, recoveryProof, newPasswordKeys, encodeRecoveryKey, decodeRecoveryKey, type Kdf, type KeyBundle, type PasswordChange, type RecoveryKeyChange, type Recovered, type NewAccount } from "./vault.primitives.ts";
import { sealBlob, openBlob } from "./vault.blobs.ts";
export { BLOB_CHUNK, encodeRecoveryKey, decodeRecoveryKey, type Kdf, type KeyBundle, type PasswordChange, type RecoveryKeyChange, type Recovered, type NewAccount } from "./vault.primitives.ts";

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

  /** Encrypt a file in authenticated chunks. */
  async sealBlob(id: string, bytes: Uint8Array): Promise<Uint8Array> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    return sealBlob(this.#accountKey, id, bytes);
  }

  /** Return null when a file chunk fails authentication. */
  async openBlob(id: string, bytes: Uint8Array): Promise<Uint8Array | null> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    return openBlob(this.#accountKey, id, bytes);
  }

  /** Decrypt records in a single worker request. */
  async openRecords(items: { id: string; ciphertext: string }[]): Promise<(unknown | null)[]> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    return openRecords(this.#accountKey, items);
  }

  // ── View-only sharing ─────────────────────────────────────────────────
  // A share gets its own random key so the account key never leaves the browser. The key is
  // either put in the link fragment (public view) or sealed to a recipient's public key.

  /** A fresh share link identifier. Rotating it invalidates links shared earlier. */
  async newShareToken(): Promise<string> {
    await sodium.ready;
    return enc(sodium.randombytes_buf(24));
  }

  /** Make a fresh share link: a random token, share key and sealed initial snapshot. */
  async createShare(itemId: string, value: unknown): Promise<{ token: string; key: string; ownerKey: string; ciphertext: string }> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    const token = await this.newShareToken();
    const key = sodium.randombytes_buf(32);
    const ciphertext = enc(seal(key, `share:${token}`, sodium.from_string(JSON.stringify(value))));
    const ownerKey = enc(seal(this.#accountKey, `share-owner:${itemId}`, key));
    const encoded = enc(key);
    sodium.memzero(key);
    return { token, key: encoded, ownerKey, ciphertext };
  }

  /** Open the owner's wrapped share key. Null when the item or account doesn't match. */
  #openOwnerShareKey(itemId: string, ownerKey: string): Uint8Array | null {
    if (!this.#accountKey) throw new Error("locked");
    return open(this.#accountKey, `share-owner:${itemId}`, dec(ownerKey));
  }

  /** Reveal the share key to the owner's browser so it can build a public link. */
  async ownerShareKey(itemId: string, ownerKey: string): Promise<string> {
    await sodium.ready;
    const key = this.#openOwnerShareKey(itemId, ownerKey);
    if (!key) throw new Error("share_key");
    const encoded = enc(key);
    sodium.memzero(key);
    return encoded;
  }

  /** Re-encrypt the current item under an existing share key, for the same link token. */
  async updateShare(itemId: string, ownerKey: string, token: string, value: unknown): Promise<string> {
    await sodium.ready;
    const key = this.#openOwnerShareKey(itemId, ownerKey);
    if (!key) throw new Error("share_key");
    try {
      return enc(seal(key, `share:${token}`, sodium.from_string(JSON.stringify(value))));
    } finally {
      sodium.memzero(key);
    }
  }

  /** Seal the share key to a recipient's public key (anonymous sealed box). */
  async wrapShareKey(itemId: string, ownerKey: string, recipientPublicKey: string): Promise<string> {
    await sodium.ready;
    const key = this.#openOwnerShareKey(itemId, ownerKey);
    if (!key) throw new Error("share_key");
    try {
      return enc(sodium.crypto_box_seal(key, dec(recipientPublicKey)));
    } finally {
      sodium.memzero(key);
    }
  }

  /** Open a public link snapshot with the key carried in the URL fragment. */
  async openPublicShare(token: string, keyText: string, ciphertext: string): Promise<unknown> {
    await sodium.ready;
    return openPublicShare(token, keyText, ciphertext);
  }

  /** Open an account-granted share with the recipient's keypair. */
  async openAccountShare(
    wrappedPrivateKey: string,
    publicKey: string,
    wrappedShareKey: string,
    token: string,
    ciphertext: string,
  ): Promise<unknown> {
    await sodium.ready;
    if (!this.#accountKey) throw new Error("locked");
    return openAccountShare(this.#accountKey, wrappedPrivateKey, publicKey, wrappedShareKey, token, ciphertext);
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
    const key = readAccountKey(encoded, wrappedPrivateKey);
    if (!key) return false;
    if (this.#accountKey) sodium.memzero(this.#accountKey);
    this.#accountKey = key;
    return true;
  }
}
