/**
 * Share the single tab-wide crypto Web Worker across all prefill products so
 * libsodium WASM is downloaded and booted once and the unlocked account key
 * never needs to leave the worker on SPA product switches.
 */
export { vault } from "../../../../../prefill-notes/apps/notes-web/src/crypto/client";
export type { Kdf, KeyBundle, NewAccount, PasswordChange, RecoveryKeyChange, Recovered } from "./vault";
