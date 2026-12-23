import {driveBytes} from "../DrivePicker";
import * as Comlink from "comlink";
import { api, ApiError } from "../api";
import { vault } from "../crypto/client";
import { report } from "../report";
import type { FileRec } from "./types";

/** Without object storage a file is one encrypted record, so there is a ceiling. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** With it, every file is encrypted in the browser and kept in the bucket, whatever its size. */
export const MAX_EXTERNAL_BYTES = 100 * 1024 * 1024;

export type FileKind = "image" | "video" | "audio" | "pdf" | "other";

const IMAGE = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const VIDEO = new Set(["video/mp4", "video/webm", "video/ogg", "video/quicktime"]);
const AUDIO = new Set(["audio/mpeg", "audio/wav", "audio/ogg", "audio/mp4", "audio/webm", "audio/x-m4a", "audio/aac"]);

/** What a file is, from its type and name. Only these kinds are ever shown inline; SVG and HTML never are. */
export function fileKind(mime: string, name = ""): FileKind {
  const m = mime.toLowerCase();
  if (m === "application/pdf" || (!m && /\.pdf$/i.test(name))) return "pdf";
  if (IMAGE.has(m)) return "image";
  if (VIDEO.has(m)) return "video";
  if (AUDIO.has(m)) return "audio";
  return "other";
}

export const isPdf = (f: File) => fileKind(f.type, f.name) === "pdf";

/** The browser's File as a record, base64 without the data-URL prefix. */
export function readFile(f: File): Promise<Omit<FileRec, "created"> | null> {
  if (f.size === 0 || f.size > MAX_FILE_BYTES) return Promise.resolve(null);
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      resolve({ type: "file", name: f.name || "file", mime: f.type || "application/octet-stream", size: f.size, data: s.slice(s.indexOf(",") + 1) });
    };
    r.onerror = () => resolve(null);
    r.readAsDataURL(f);
  });
}

const urls = new Map<string, string>();

/** Download and decrypt a file kept in object storage. */
async function fetchBlob(id: string): Promise<Uint8Array> {
  const { url } = await api.blobUrl(id);
  const res = await fetch(url);
  if (!res.ok) {
    void report("download", new Error("download failed"), { status: String(res.status) });
    throw new Error("download failed");
  }
  const plain = await vault.openBlob(id, Comlink.transfer(new Uint8Array(await res.arrayBuffer()), []));
  if (!plain) {
    void report("download", new Error("file did not decrypt"));
    throw new Error("this file didn't decrypt");
  }
  return plain;
}

/** The file's bytes, from the record or from object storage. */
export async function fileBytes(id: string, rec: FileRec): Promise<Uint8Array> {
  if(rec.fromDrive)return driveBytes(rec.fromDrive,id);
  return rec.ext ? fetchBlob(id) : Uint8Array.from(atob(rec.data), (c) => c.charCodeAt(0));
}

/** A blob: address for the bytes, made once per file. The caller never has to revoke it. */
export async function fileUrl(id: string, rec: FileRec): Promise<string> {
  const have = urls.get(id);
  if (have) return have;
  const bytes = await fileBytes(id, rec);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: rec.mime }));
  urls.set(id, url);
  return url;
}

let info: Promise<{ enabled: boolean; max_bytes: number }> | null = null;
/**
 * Whether this server keeps files in object storage. Asked once. A failed question is asked again
 * next time and never read as "no", which would put a file in the database.
 */
export const storageInfo = () =>
  (info ??= api.blobsInfo().catch((e) => {
    info = null;
    throw e;
  }));

/** The most one file may be, given where this server keeps files. */
export async function maxFileBytes(): Promise<number> {
  return (await storageInfo()).enabled ? MAX_EXTERNAL_BYTES : MAX_FILE_BYTES;
}

/**
 * Encrypt a file here, reserve room, and put it in the bucket. The file's bytes never leave
 * the browser unencrypted. Throws an ApiError (storage_full, network…) for the caller to show.
 */
export async function uploadFile(id: string, f: File, onProgress?: (fraction: number) => void, signal?:AbortSignal): Promise<void> {
  const sealed = await vault.sealBlob(id, new Uint8Array(await f.arrayBuffer()));
  signal?.throwIfAborted();
  const { url } = await api.reserveBlob(id, sealed.length);
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    signal?.throwIfAborted();
    xhr.open("PUT", url);
    const abort=()=>xhr.abort();
    signal?.addEventListener("abort",abort,{once:true});
    xhr.onloadend=()=>signal?.removeEventListener("abort",abort);
    xhr.onabort=()=>reject(new DOMException("Upload canceled","AbortError"));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new ApiError("upload_incomplete", xhr.status));
    };
    xhr.onerror = () => reject(new ApiError("network", 0));
    xhr.send(sealed as unknown as XMLHttpRequestBodyInit);
  });
  await api.commitBlob(id);
  urls.delete(id);
}

/** What a PDF page keeps in its body: which file, and the marks on it. */
export type PdfMark =
  | { id: string; t: "hl"; page: number; color: string; /** [x, y, w, h] as fractions of the page */ rects: [number, number, number, number][]; text?: string }
  | { id: string; t: "ink"; page: number; color: string; w: number; pts: [number, number][] }
  | { id: string; t: "note"; page: number; x: number; y: number; text: string };
export type PdfDoc = { v: 1; file: string; marks: PdfMark[] };

export function parsePdf(body: string): PdfDoc {
  try {
    const d = JSON.parse(body) as Partial<PdfDoc>;
    if (typeof d.file === "string") return { v: 1, file: d.file, marks: Array.isArray(d.marks) ? d.marks : [] };
  } catch {
    /* fall through */
  }
  return { v: 1, file: "", marks: [] };
}
export const serializePdf = (d: PdfDoc) => JSON.stringify(d);
