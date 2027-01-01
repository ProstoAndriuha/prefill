import { ApiError } from "../api";
import type { Tab } from "./grid";

export const sources = ["drive", "notes", "journal", "tasks"] as const;

export type Source = (typeof sources)[number];

export type Data = {
  type: "docs" | "sheets" | "folder" | "file" | "image";
  name: string;
  created: number;
  updated?: number;
  parent?: string;
  star?: boolean;
  driveTrash?: number;
  body?: string;
  document?: import("@tiptap/react").JSONContent;
  tabs?: Tab[]; // Legacy sparse sheets, read until first edit
  ironcalc?: string; // Native workbook bytes inside the encrypted record
  links?: string[];
  mime?: string;
  data?: string;
  size?: number;
  ext?: boolean;
  /** Folder personality: a product pixel icon and a colour. */
  icon?: string;
  color?: string;
  /** Docs: chosen document style (editorial, academic, business, minimal, typewriter, letter) and optional word goal. */
  docStyle?: string;
  goal?: number;
};

export type Link = { id: string; app: Source | "docs" | "sheets"; name: string };

export type Item = { id: string; version: number; source: Source; data: Data };

export function download(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export const isFile = (item: Item) => ["file", "image"].includes(item.data.type);

export async function request<T>(source: Source, path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch("/" + source + "/api/" + path, {
    method,
    headers: { "x-prefill-app": source, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(out?.error ?? "network", res.status);
  return out;
}
