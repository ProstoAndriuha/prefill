import { api, ApiError } from "../api";
import type { RefObject } from "react";

const PENDING_BLOBS = "prefill-notes-blobs-to-free";
export const pendingBlobs = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(PENDING_BLOBS) ?? "[]");
  } catch {
    return [];
  }
};
export const remember = (id: string) => localStorage.setItem(PENDING_BLOBS, JSON.stringify([...new Set([...pendingBlobs(), id])]));
export const forget = (id: string) => localStorage.setItem(PENDING_BLOBS, JSON.stringify(pendingBlobs().filter((x) => x !== id)));


/** Retry freeing storage after deletion when the server was unavailable. */
export async function freeStoredBlob(id: string, usage: RefObject<(bytes: number) => void>) {
  try {
    await api.deleteBlob(id);
    usage.current((await api.me())?.plan.storage_used_bytes ?? 0);
    forget(id);
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) remember(id);
  }
}
