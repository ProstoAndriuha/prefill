import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { JSONContent } from "@tiptap/core";


import { CliError } from "../args.ts";
import { MAX_EXTERNAL_FILE_BYTES, MAX_INLINE_FILE_BYTES, PrefillClient, type Source } from "../client.ts";
import { guessMime } from "../mime.ts";

export type DriveData = {
  type: "docs" | "sheets" | "folder" | "file" | "image";
  name: string;
  created: number;
  updated?: number;
  parent?: string;
  star?: boolean;
  driveTrash?: number;
  body?: string;
  document?: JSONContent;
  tabs?: { name: string; cells: Record<string, string> }[];
  ironcalc?: string;
  links?: string[];
  mime?: string;
  data?: string;
  size?: number;
  ext?: boolean;
  icon?: string;
  color?: string;
  docStyle?: string;
  goal?: number;
};

export type DriveItem = {
  id: string;
  version: number;
  source: Source;
  data: DriveData;
};

export const DRIVE_TYPES = new Set(["docs", "sheets", "folder", "file", "image"]);

export function driveCategory(data: DriveData): "record" | "file" | "trash" {
  if (data.driveTrash) return "trash";
  if (data.type === "file" || data.type === "image") return "file";
  return "record";
}

export async function loadDriveItems(client: PrefillClient, sources: Source[] = ["drive"]): Promise<DriveItem[]> {
  const items: DriveItem[] = [];
  for (const source of sources) {
    const rows = await client.listRecords<Record<string, unknown>>(source);
    for (const r of rows) {
      if ("fromDrive" in r.data) continue;
      const type = r.data.type;
      if (typeof type !== "string" || !DRIVE_TYPES.has(type)) continue;
      const d = r.data as unknown as DriveData;
      if (d.type === "image") {
        d.name ||= `Drawing image ${r.id.slice(0, 6)}`;
        d.mime ||= d.data?.match(/^data:([^;]+)/)?.[1] || "image/png";
      }
      items.push({ id: r.id, version: r.version, source, data: d });
    }
  }
  items.sort((a, b) => (b.data.updated ?? b.data.created ?? 0) - (a.data.updated ?? a.data.created ?? 0));
  return items;
}

export async function downloadDriveItemBytes(client: PrefillClient, item: DriveItem): Promise<Uint8Array> {
  if (item.data.driveTrash) {
    throw new CliError("item_in_trash", `Item ${item.id} is in trash. Restore it before downloading.`);
  }
  if (item.data.ext) {
    return client.downloadBlob(item.source, item.id);
  }
  const raw = (item.data.data ?? "").split(",").pop() ?? "";
  return new Uint8Array(Buffer.from(raw, "base64"));
}

export async function uploadDriveFile(
  client: PrefillClient,
  filePath: string,
  opts?: { name?: string; parent?: string; mime?: string },
): Promise<DriveItem> {
  const bytes = new Uint8Array(await readFile(filePath));
  const name = opts?.name ?? basename(filePath);
  const mime = opts?.mime ?? guessMime(name);
  const id = randomUUID();
  const now = Date.now();
  const info = await client.blobsInfo("drive");

  let data: DriveData;
  if (info.enabled) {
    const limit = Math.min(MAX_EXTERNAL_FILE_BYTES, info.max_bytes || MAX_EXTERNAL_FILE_BYTES);
    if (bytes.length > limit) {
      throw new CliError("file_too_large", `File size (${bytes.length}) exceeds storage limit (${limit} bytes).`);
    }
    await client.uploadBlob("drive", id, bytes);
    data = {
      type: "file",
      name,
      mime,
      size: bytes.length,
      ext: true,
      data: "",
      created: now,
      updated: now,
      ...(opts?.parent ? { parent: opts.parent } : {}),
    };
  } else {
    if (bytes.length > MAX_INLINE_FILE_BYTES) {
      throw new CliError("file_too_large", `File size (${bytes.length}) exceeds inline limit (${MAX_INLINE_FILE_BYTES} bytes).`);
    }
    data = {
      type: "file",
      name,
      mime,
      size: bytes.length,
      data: Buffer.from(bytes).toString("base64"),
      created: now,
      updated: now,
      ...(opts?.parent ? { parent: opts.parent } : {}),
    };
  }

  try {
    const written = await client.putRecord("drive", id, 0, data, "file");
    return { id, version: written.version, source: "drive", data };
  } catch (err) {
    if (data.ext) await client.deleteBlob("drive", id).catch(() => {});
    throw err;
  }
}

export function summarizeItem(item: DriveItem) {
  return {
    id: item.id,
    version: item.version,
    source: item.source,
    type: item.data.type,
    name: item.data.name,
    parent: item.data.parent ?? "",
    mime: item.data.mime ?? null,
    size: item.data.size ?? null,
    ext: Boolean(item.data.ext),
    star: Boolean(item.data.star),
    trashedAt: item.data.driveTrash ?? null,
    created: item.data.created,
    updated: item.data.updated ?? item.data.created,
  };
}
