

import { Node, type JSONContent } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";



import { type DriveData } from "./drive.ts";

export const DOC_STYLES = new Set(["minimal", "editorial", "academic", "business", "typewriter", "letter"]);

export const HeadlessAttachmentBlock = Node.create({
  name: "attachment",
  group: "block",
  atom: true,
  addAttributes() {
    return { id: { default: "" } };
  },
  parseHTML() {
    return [{ tag: "div[data-attachment-id]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-attachment-id": HTMLAttributes.id ?? "" }];
  },
  markdownTokenName: "attachment",
  markdownTokenizer: {
    name: "attachment",
    level: "block",
    start(src: string) {
      return src.indexOf("::attachment[");
    },
    tokenize(src: string) {
      const m = /^::attachment\[([a-f\d-]+)\][ \t]*(?:\n|$)/i.exec(src);
      if (!m) return undefined;
      return { type: "attachment", raw: m[0], id: m[1] };
    },
  },
  parseMarkdown(token) {
    const id = typeof (token as { id?: unknown }).id === "string" ? (token as { id: string }).id : "";
    return { type: "attachment", attrs: { id } };
  },
  renderMarkdown(node: JSONContent) {
    return `::attachment[${node.attrs?.id ?? ""}]\n`;
  },
});

export const HeadlessSheetEmbed = Node.create({
  name: "sheetEmbed",
  group: "block",
  atom: true,
  addAttributes() {
    return { id: { default: "" } };
  },
  parseHTML() {
    return [{ tag: "div[data-sheet-embed]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-sheet-embed": HTMLAttributes.id ?? "" }];
  },
  markdownTokenName: "sheetEmbed",
  markdownTokenizer: {
    name: "sheetEmbed",
    level: "block",
    start(src: string) {
      return src.indexOf("::sheet[");
    },
    tokenize(src: string) {
      const m = /^::sheet\[([a-f\d-]+)\][ \t]*(?:\n|$)/i.exec(src);
      if (!m) return undefined;
      return { type: "sheetEmbed", raw: m[0], id: m[1] };
    },
  },
  parseMarkdown(token) {
    const id = typeof (token as { id?: unknown }).id === "string" ? (token as { id: string }).id : "";
    return { type: "sheetEmbed", attrs: { id } };
  },
  renderMarkdown(node: JSONContent) {
    return `::sheet[${node.attrs?.id ?? ""}]\n`;
  },
});

let cachedManager: MarkdownManager | null = null;
export function markdownManager(): MarkdownManager {
  if (!cachedManager) {
    cachedManager = new MarkdownManager({
      extensions: [
        StarterKit.configure({ link: { openOnClick: false } }),
        TableKit,
        HeadlessAttachmentBlock,
        HeadlessSheetEmbed,
      ],
    });
  }
  return cachedManager;
}

export function markdownToDoc(markdown: string): JSONContent {
  return markdownManager().parse(markdown);
}

export function docToMarkdown(data: Pick<DriveData, "document" | "body">): string {
  if (data.document) return markdownManager().serialize(data.document);
  return data.body ?? "";
}

export function docToPlainText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  const sep = ["paragraph", "heading", "blockquote", "listItem", "codeBlock", "tableRow"].includes(node.type ?? "") ? "\n" : "";
  return node.content.map((c) => docToPlainText(c)).join(sep ? "" : "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function extractEmbedLinks(node: JSONContent | undefined): string[] {
  const ids = new Set<string>();
  const walk = (n: JSONContent | undefined) => {
    if (!n) return;
    if ((n.type === "attachment" || n.type === "sheetEmbed") && typeof n.attrs?.id === "string" && n.attrs.id) {
      ids.add(n.attrs.id);
    }
    if (Array.isArray(n.content)) {
      for (const child of n.content) walk(child);
    }
  };
  walk(node);
  return [...ids];
}

export function countWords(text: string): number {
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}
