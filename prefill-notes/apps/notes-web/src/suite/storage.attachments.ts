import { vault } from "../crypto/client";
import { ApiError } from "../api";
import { type Item, request } from "./storage.types.ts";

export type AttachmentFailure = { kind: "trash" | "missing" | "offline" | "download" | "decrypt" | "unavailable"; title: string; detail: string; canRetry: boolean };

export class AttachmentError extends Error {
  kind: AttachmentFailure["kind"];
  constructor(kind: AttachmentFailure["kind"], message: string) {
    super(message);
    this.name = "AttachmentError";
    this.kind = kind;
  }
}

export function describeAttachmentError(e: unknown): AttachmentFailure {
  const kind = e instanceof AttachmentError ? e.kind : "unavailable";
  switch (kind) {
    case "trash":
      return { kind, title: "This file is in the Trash", detail: "Restore it from Trash first, then open or download it.", canRetry: false };
    case "missing":
      return { kind, title: "The file isn't on the server", detail: "Its encrypted copy is missing from storage. It may have been removed, or the storage was reset.", canRetry: true };
    case "offline":
      return { kind, title: "Couldn't reach the server", detail: "Check your connection, then try again.", canRetry: true };
    case "download":
      return { kind, title: "Download failed", detail: "The server answered with an error. Try again in a moment.", canRetry: true };
    case "decrypt":
      return { kind, title: "Couldn't decrypt this file", detail: "The key doesn't match the stored copy, or the file is damaged. A fresh download may help.", canRetry: true };
    default:
      return { kind, title: "Preview unavailable", detail: "Something went wrong while loading this file. Try again.", canRetry: true };
  }
}

export async function bytes({ source, id, data }: Item) {
  if (data.driveTrash) throw new AttachmentError("trash", "Restore this file first.");
  if (!data.ext) {
    try {
      return Uint8Array.from(atob((data.data ?? "").split(",").pop()!), (c) => c.charCodeAt(0));
    } catch {
      throw new AttachmentError("decrypt", "The stored copy of this file could not be read.");
    }
  }
  let url: string;
  try {
    ({ url } = await request<{ url: string }>(source, "blobs/" + id));
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 410)) throw new AttachmentError("missing", "This file is no longer stored on the server.");
    throw new AttachmentError("offline", "Could not reach the server for this file.");
  }
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new AttachmentError("offline", "The download could not reach storage.");
  }
  if (res.status === 404 || res.status === 410) throw new AttachmentError("missing", "The encrypted copy of this file is missing from storage.");
  if (!res.ok) throw new AttachmentError("download", "Storage answered with " + res.status + ".");
  let raw: Uint8Array;
  try {
    raw = new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new AttachmentError("offline", "The download was interrupted.");
  }
  // An empty body when the record expects bytes means the stored copy is gone, not a bad key.
  if (!raw.length && (data.size ?? 0) > 0) throw new AttachmentError("missing", "The stored copy of this file is empty.");
  let plain: Uint8Array | null;
  try {
    plain = await vault.openBlob(id, raw);
  } catch {
    plain = null;
  }
  if (!plain) throw new AttachmentError("decrypt", "Could not decrypt this file.");
  return plain;
}
