/**
 * Save many files without holding them all in memory: each is fetched, decrypted, written and
 * let go. Where the browser can write into a folder (Chrome, Edge) they go there one by one;
 * elsewhere they are packed into zips of a few hundred megabytes. No app code in here.
 */

export type Item = {
  /** Path inside the download; `/` makes a folder. */
  name: string;
  date?: Date;
  /** Known size in bytes: a file already in the folder at this size isn't fetched again. */
  size?: number;
  load: () => Promise<Uint8Array>;
};

export type Saved = {
  /** `cancelled`: the person closed the folder picker. */
  cancelled: boolean;
  saved: number;
  failed: number;
  zips: number;
};

/** A zip is handed to the browser once it holds this much, to keep memory in bounds. */
export const PART_BYTES = 400 * 1024 * 1024;

/** A name that is safe as one file or folder name on every system. */
export function safeName(name: string, fallback = "file"): string {
  const s = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "")
    .trim();
  if (s.length <= 100) return s || fallback;
  const ext = s.match(/\.\w{1,8}$/)?.[0] ?? "";
  return s.slice(0, 100 - ext.length) + ext;
}

/** `name`, or `name (2)` and so on until it isn't taken. Takes it. Case doesn't count. */
export function unique(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > name.lastIndexOf("/") + 1 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let out = name;
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${stem} (${n})${ext}`;
  taken.add(out.toLowerCase());
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip built one file at a time, stored (photos and video are compressed already). */
export function zipWriter() {
  const enc = new TextEncoder();
  const locals: Blob[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  return {
    get bytes() {
      return offset;
    },
    get count() {
      return centrals.length;
    },
    add(path: string, data: Uint8Array, when = new Date()) {
      const name = enc.encode(path);
      const crc = crc32(data);
      const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
      const date = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
      const local = new Uint8Array(30 + name.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // names are UTF-8
      lv.setUint16(10, time, true);
      lv.setUint16(12, date, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, name.length, true);
      local.set(name, 30);
      const central = new Uint8Array(46 + name.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(12, time, true);
      cv.setUint16(14, date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      central.set(name, 46);
      // A Blob per file lets the browser move it out of memory.
      locals.push(new Blob([local as BlobPart, data as BlobPart]));
      centrals.push(central);
      offset += local.length + data.length;
    },
    finish(): Blob {
      const size = centrals.reduce((n, c) => n + c.length, 0);
      const end = new Uint8Array(22);
      const ev = new DataView(end.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, centrals.length, true);
      ev.setUint16(10, centrals.length, true);
      ev.setUint32(12, size, true);
      ev.setUint32(16, offset, true);
      return new Blob([...locals, ...(centrals as BlobPart[]), end as BlobPart], { type: "application/zip" });
    },
  };
}

type Folder = {
  getDirectoryHandle(name: string, o: { create: boolean }): Promise<Folder>;
  getFileHandle(name: string, o?: { create: boolean }): Promise<{
    getFile(): Promise<{ size: number }>;
    createWritable(): Promise<{ write(data: BlobPart): Promise<void>; close(): Promise<void> }>;
  }>;
};
type Picker = { showDirectoryPicker?: (o: { mode: "readwrite" }) => Promise<Folder> };

function hand(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Save `items` as `<title>/…`. Call straight from a click: the folder picker needs one.
 * A file that can't be fetched is counted and skipped; a disk that can't be written throws.
 */
export async function saveAll(items: Item[], title: string, progress: (done: number, total: number) => void): Promise<Saved> {
  const out: Saved = { cancelled: false, saved: 0, failed: 0, zips: 0 };
  const pick = (globalThis as Picker).showDirectoryPicker;
  let root: Folder | null = null;
  if (pick) {
    try {
      root = await (await pick({ mode: "readwrite" })).getDirectoryHandle(title, { create: true });
    } catch (e) {
      if ((e as Error).name === "AbortError") return { ...out, cancelled: true };
      // Not allowed here (a frame, a policy): zips still work.
    }
  }
  let zip = zipWriter();
  const flush = () => {
    if (!zip.count) return;
    out.zips++;
    hand(zip.finish(), `${title}-${out.zips}.zip`);
    zip = zipWriter();
  };
  for (const [i, item] of items.entries()) {
    progress(i, items.length);
    const parts = item.name.split("/");
    const file = parts.pop()!;
    let dir = root;
    for (const part of parts) if (dir) dir = await dir.getDirectoryHandle(part, { create: true });
    if (dir && item.size !== undefined) {
      const have = await dir.getFileHandle(file).then((h) => h.getFile(), () => null);
      if (have?.size === item.size) {
        out.saved++;
        continue;
      }
    }
    let data: Uint8Array;
    try {
      data = await item.load();
    } catch {
      out.failed++;
      continue;
    }
    if (dir) {
      const w = await (await dir.getFileHandle(file, { create: true })).createWritable();
      await w.write(data as BlobPart);
      await w.close();
    } else {
      zip.add(`${title}/${item.name}`, data, item.date);
      if (zip.bytes >= PART_BYTES) flush();
    }
    out.saved++;
  }
  flush();
  progress(items.length, items.length);
  return out;
}

/** One line on how it went. */
export function savedNote({ cancelled, saved, failed, zips }: Saved): string {
  if (cancelled) return "";
  const count = (n: number) => `${n} file${n === 1 ? "" : "s"}`;
  const where = zips ? ` in ${zips} zip${zips === 1 ? "" : "s"}` : "";
  return `Saved ${count(saved)}${where}.${failed ? ` ${count(failed)} couldn't be downloaded and ${failed === 1 ? "is" : "are"} left out.` : ""}`;
}
