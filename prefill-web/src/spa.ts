/**
 * Lightweight client-side SPA router and in-memory session/handoff bridge
 * shared across all prefill products mounted by prefill-web.
 *
 * Security / E2EE invariants:
 * - No plaintext or keys are persisted to storage.
 * - The in-memory handoff key is single-use and cleared on consumption or logout.
 * - Clearing session wipes all registered in-memory decrypted stores and the
 *   encrypted IndexedDB cache.
 */
import { canonicalPath, configureDocument, productFromPath, type ProductId } from "./product.ts";
import { clearCiphertextCache } from "./record-cache.ts";

export type SharedMe = {
  user: { id: string; email: string; email_verified: boolean; recovery_key_set: boolean };
  plan: { id: string; name: string; storage_limit_bytes: number; storage_used_bytes: number };
  kdf: { salt: string; opslimit: number; memlimit_kib: number };
  keys: { wrapped_account_key: string; public_key: string; wrapped_private_key: string };
};

type Listener = () => void;

const routeListeners = new Set<Listener>();
const clearListeners = new Set<Listener>();

let spaEnabled = false;
let currentLocation = typeof location !== "undefined" ? location.pathname + location.search + location.hash : "/";
let sharedMe: SharedMe | null = null;
let inMemoryHandoff: { target: string; key: string } | null = null;
let prefetchedMe: Promise<SharedMe | null> | null = null;
let productPrefetcher: ((id: ProductId) => void) | null = null;

/** Start fetching /api/account/me immediately at t=0 in parallel with lazy product chunks. */
export function prefetchMe(product: ProductId) {
  if (typeof fetch === "undefined" || sharedMe || prefetchedMe) return;
  const apiApp = product === "books" || product === "docs" || product === "sheets" ? "drive" : product;
  prefetchedMe = fetch(`/${apiApp}/api/account/me`, {
    headers: { "x-prefill-app": apiApp },
    credentials: "same-origin",
  })
    .then(async (res) => {
      if (res.status === 401) return null;
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as SharedMe | null;
      if (data && data.user?.id) return data;
      return null;
    })
    .catch(() => null);
}

/** Consume the in-flight t=0 profile fetch once, if one was started. */
export function consumePrefetchedMe(): Promise<SharedMe | null> | null {
  const p = prefetchedMe;
  prefetchedMe = null;
  return p;
}

export function registerProductPrefetcher(fn: (id: ProductId) => void) {
  productPrefetcher = fn;
}

export function prefetchProduct(id: ProductId) {
  productPrefetcher?.(id);
}

function notifyRoute() {
  if (typeof location === "undefined") return;
  const path = canonicalPath(location.pathname);
  if (path !== location.pathname) {
    history.replaceState(history.state, "", path + location.search + location.hash);
  }
  currentLocation = path + location.search + location.hash;
  configureDocument(productFromPath(path));
  for (const fn of routeListeners) fn();
}

/** Enable SPA navigation in the unified prefill-web shell. */
export function enableSpaRouter() {
  if (spaEnabled || typeof window === "undefined") return;
  spaEnabled = true;
  window.addEventListener("popstate", notifyRoute);
}

export function isSpaEnabled() {
  return spaEnabled;
}

export function subscribeRoute(listener: Listener): () => void {
  routeListeners.add(listener);
  return () => routeListeners.delete(listener);
}

export function getRouteSnapshot(): string {
  return currentLocation;
}

export function getActiveProduct(): ProductId {
  if (typeof location === "undefined") return "notes";
  return productFromPath(canonicalPath(location.pathname));
}

/** Navigate to another prefill product in-place (without a full page reload) when SPA mode is active. */
export function spaNavigate(href: string, target: string, handoffKey?: string | null): boolean {
  if (!spaEnabled || typeof window === "undefined") return false;
  const dest = new URL(href, location.href);
  if (dest.origin !== location.origin) return false;
  if (handoffKey) {
    inMemoryHandoff = { target, key: handoffKey };
  }
  history.pushState(null, "", dest.pathname + dest.search + dest.hash);
  notifyRoute();
  return true;
}

/** Consume a single-use in-memory handoff key for the given target app. */
export function consumeInMemoryHandoff(appId: string): string | null {
  if (!inMemoryHandoff) return null;
  const { target, key } = inMemoryHandoff;
  if (target === appId) {
    inMemoryHandoff = null;
    return key;
  }
  return null;
}

/** Shared authenticated profile in memory for instant product switches. */
export function getSharedMe(): SharedMe | null {
  return sharedMe;
}

export function setSharedMe(me: SharedMe | null) {
  if (sharedMe && me && sharedMe.user.id !== me.user.id) {
    clearAllCaches();
  }
  sharedMe = me;
}

/** Register an in-memory store cleanup hook to run on logout / session end / lock. */
export function onClearCaches(listener: Listener): () => void {
  clearListeners.add(listener);
  return () => clearListeners.delete(listener);
}

/** Wipe all in-memory decrypted stores, session state, and encrypted IndexedDB cache. */
export function clearAllCaches(includeIndexedDb = true) {
  sharedMe = null;
  inMemoryHandoff = null;
  prefetchedMe = null;
  for (const fn of clearListeners) {
    try {
      fn();
    } catch {
      /* ignore cleanup errors */
    }
  }
  if (includeIndexedDb) void clearCiphertextCache();
}
