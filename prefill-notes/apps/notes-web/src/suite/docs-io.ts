import type { JSONContent } from "@tiptap/react";
import { fileKind } from "../notes/files";
import { base64ToBytes, type SharedAttachment } from "./share";
import { bytes, download, isFile, type Item } from "./storage";
import { docxBlob, type DocxEmbed } from "./docx";
import { sheetPreviewRows, sheetPreviewCols, sheetRows } from "./docs-context";
import { foldDocument } from "./product-motion";

/** Unique attachment or live sheet ids for Drive links and Word downloads. */
export function embedIds(doc: JSONContent, kind?: DocxEmbed["type"]): string[] {
  const out = new Set<string>();
  const walk = (n: JSONContent) => {
    const matches = kind ? n.type === kind : n.type === "attachment" || n.type === "sheetEmbed";
    if (matches && typeof n.attrs?.id === "string" && n.attrs.id) out.add(n.attrs.id);
    n.content?.forEach(walk);
  };
  walk(doc);
  return [...out];
}

async function imagePreview(data: Uint8Array, mime: string) {
  const bitmap = await createImageBitmap(new Blob([data as BlobPart], { type: mime }));
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1120 / bitmap.width, 1520 / bitmap.height);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (png) return { png: new Uint8Array(await png.arrayBuffer()), width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

export async function fileToImageDataUrl(file: File): Promise<string> {
  if (/svg/i.test(file.type) || /\.svg$/i.test(file.name)) {
    throw new Error("SVG images cannot be pasted directly. Convert to PNG or JPEG first.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Image exceeds the 5 MB inline limit.");
  }
  // Small images keep original data URL; larger ones are downscaled gently via canvas.
  if (file.size <= 1.2 * 1024 * 1024) {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read image.")));
      reader.onerror = () => reject(new Error("Could not read image."));
      reader.readAsDataURL(file);
    });
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / bitmap.width, 1600 / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not resize image.");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.88);
  } finally {
    bitmap.close();
  }
}

export async function downloadWord(name: string, doc: JSONContent, source: { items: Item[] } | { attachments?: Record<string, SharedAttachment> }) {
  const embeds = new Map<string, DocxEmbed>();
  const attachments = "attachments" in source ? source.attachments : undefined;
  for (const id of embedIds(doc, "attachment")) {
    const item = "items" in source ? source.items.find((i) => i.id === id && isFile(i) && !i.data.driveTrash) : undefined;
    const shared = attachments && Object.hasOwn(attachments, id) ? attachments[id] : undefined;
    const file = shared ?? item?.data;
    if (!file?.name) continue;
    const embed: DocxEmbed = { type: "attachment", name: file.name };
    embeds.set(id, embed);
    const mime = file.mime ?? "";
    if (fileKind(mime, file.name) !== "image") continue;
    try {
      if (item) embed.image = await imagePreview(await bytes(item), mime);
      else if (shared) embed.image = await imagePreview(base64ToBytes(shared.data), mime);
    } catch {
      // Keep the filename even when the file cannot be read or decoded.
    }
  }
  if ("items" in source) {
    for (const id of embedIds(doc, "sheetEmbed")) {
      const data = source.items.find((i) => i.id === id)?.data;
      if (data?.type !== "sheets" || data.driveTrash) continue;
      const embed: DocxEmbed = { type: "sheetEmbed", name: data.name };
      embeds.set(id, embed);
      if (!data.ironcalc && !data.tabs?.length) continue;
      try {
        const { workbookPreview } = await import("./workbook");
        const preview = await workbookPreview({ ironcalc: data.ironcalc, tabs: data.tabs }, sheetPreviewRows, sheetPreviewCols);
        embed.rows = sheetRows(preview.rows);
      } catch {
        // Leave a named placeholder if the workbook is unavailable.
      }
    }
  }
  download(name + ".docx", docxBlob(name, doc, embeds));
  foldDocument();
}
