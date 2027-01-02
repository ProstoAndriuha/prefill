import { seal, open, BLOB_CHUNK, BLOB_OVERHEAD } from "./vault.primitives.ts";

export function sealBlob(key: Uint8Array, id: string, bytes: Uint8Array): Uint8Array {
  const pieces = Math.max(1, Math.ceil(bytes.length / BLOB_CHUNK));
  const out = new Uint8Array(bytes.length + pieces * BLOB_OVERHEAD);
  let at = 0;
  for (let i = 0; i < pieces; i++) {
    const sealed = seal(key, `blob:${id}:${i}:${i === pieces - 1 ? 1 : 0}`, bytes.subarray(i * BLOB_CHUNK, (i + 1) * BLOB_CHUNK));
    out.set(sealed, at);
    at += sealed.length;
  }
  return out;
}

export function openBlob(key: Uint8Array, id: string, bytes: Uint8Array): Uint8Array | null {
  const stride = BLOB_CHUNK + BLOB_OVERHEAD;
  const pieces = Math.max(1, Math.ceil(bytes.length / stride));
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i < pieces; i++) {
    const plain = open(key, `blob:${id}:${i}:${i === pieces - 1 ? 1 : 0}`, bytes.subarray(i * stride, (i + 1) * stride));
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
