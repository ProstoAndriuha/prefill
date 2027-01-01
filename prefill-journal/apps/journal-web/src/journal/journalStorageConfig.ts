import type { Journal } from "./types";
export type Status = "loading" | "ready" | "error";
/** `error` carries a message; `offline` / `waiting` mean writes are queued to retry. */
export type SaveState =
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "waiting"; pending: number; retryAt: number }
  | { kind: "offline" }
  | { kind: "error"; message: string };

export const SAVE_DELAY_MS = 600;
export const RETRY_MS = 5000;

/** Files whose stored bytes still have to be deleted, kept across reloads until the bucket says yes. */
export const PENDING_BLOBS = "prefill-journal-blobs-to-free";
export const pendingBlobs = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(PENDING_BLOBS) ?? "[]");
  } catch {
    return [];
  }
};
export const remember = (id: string) => localStorage.setItem(PENDING_BLOBS, JSON.stringify([...new Set([...pendingBlobs(), id])]));
export const forget = (id: string) => localStorage.setItem(PENDING_BLOBS, JSON.stringify(pendingBlobs().filter((x) => x !== id)));

/** How far a new print has developed: 0 blank while it encrypts, 1 faint while it uploads, 2 nearly there. Absent once done. */
export type Developing = 0 | 1 | 2;

/** What can go wrong adding a file, said to the person. */
export type AddProblem = { name: string; why: string };

/** What a new journal starts as; the form changes what the person picks. */
export const NEW_JOURNAL: Omit<Journal, "created"> = {
  type: "journal",
  name: "Daily",
  cover: "leather",
  size: "a5",
  paper: "lined",
  pages: 192,
  band: true,
  ribbon: true,
  prompts: false,
  colour: false,
  volume: 1,
};
