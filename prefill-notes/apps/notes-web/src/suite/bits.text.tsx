import type { JSONContent } from "@tiptap/react";
import { type Data, type Item } from "./storage";

export function docText(data: Pick<Data, "document" | "body">): string {
  if (data.document) {
    const out: string[] = [];
    const walk = (n: JSONContent) => {
      if (typeof n.text === "string") out.push(n.text);
      if (n.type === "paragraph" || n.type === "heading" || n.type === "listItem" || n.type === "blockquote" || n.type === "codeBlock") out.push("\n");
      n.content?.forEach(walk);
    };
    walk(data.document);
    return out.join("").replace(/\n{2,}/g, "\n").trim();
  }
  return (data.body ?? "")
    .replace(/::attachment\[[^\]]*\]/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`>#-]/g, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function docWords(data: Pick<Data, "document" | "body">): number {
  const text = docText(data);
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

export function excerpt(text: string, max = 140): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 1).trimEnd() + "…" : one;
}

export function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function fmtWhen(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `Today, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
  if (d.toDateString() === y) return "Yesterday";
  return d.getFullYear() === now.getFullYear() ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : fmtDate(ms);
}

/** "2026-12-17" → "17 Dec entry"; other labels stay as names. */
export function linkLabel(name: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(name)) {
    const d = new Date(name + "T12:00:00");
    return `${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })} entry`;
  }
  return name;
}

/** A rough byte count for records that have no stored size (docs, sheets, folders). */
export function itemBytes(item: Item): number {
  const d = item.data;
  if (d.size) return d.size;
  if (d.type === "docs") return Math.round((JSON.stringify(d.document ?? d.body ?? "").length * 3) / 4);
  if (d.type === "sheets") return d.ironcalc ? Math.round((d.ironcalc.length * 3) / 4) : Math.round(JSON.stringify(d.tabs ?? "").length);
  if (d.type === "folder") return 0;
  return d.data ? Math.round((d.data.length * 3) / 4) : 0;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
