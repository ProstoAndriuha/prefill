import workerUrl from "./crypto.worker.ts?worker&url";
import * as Comlink from "comlink";
import type { Vault } from "./vault";

export type { Kdf, KeyBundle, NewAccount, PasswordChange, RecoveryKeyChange, Recovered } from "./vault";

// Dedicated workers are controlled by their own URL scope on cold starts.
export function scopedAsset(url:string) {
 if(!location.pathname.startsWith("/books/")||!navigator.serviceWorker?.controller?.scriptURL.endsWith("/books/sw.js"))return url;
 return url.replace("/notes/assets/","/books/assets/");
}
/** The one vault for this tab. Its keys live in the worker, never on the main thread. */
export const vault = Comlink.wrap<Vault>(
  new Worker(scopedAsset(workerUrl), { type: "module" }),
);
