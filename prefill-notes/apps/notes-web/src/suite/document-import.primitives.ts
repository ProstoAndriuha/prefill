import type { JSONContent } from "@tiptap/core";
import { importLimit } from "./import-formats.ts";

export const MAX_FILE = importLimit;

export const MAX_XML = 16 * 1024 * 1024;

export const MAX_IMAGE = 2 * 1024 * 1024;

export const MAX_MEDIA_TOTAL = 6 * 1024 * 1024;

export const MAX_NODES = 150000;

export const CONTENT_WIDTH_PX = 672;

export type PageSetup = {
  paper: "letter" | "a4" | "legal";
  orientation: "portrait" | "landscape";
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
};

export type Mark = NonNullable<JSONContent["marks"]>[number];

export type Align = "left" | "center" | "right" | "justify";

export type TextTransform = "uppercase" | "lowercase" | "capitalize" | "small-caps";

export const paragraph = (content: JSONContent[] = [], attrs?: Record<string, unknown>): JSONContent => ({
  type: "paragraph",
  ...(attrs && Object.keys(attrs).length ? { attrs } : {}),
  ...(content.length ? { content } : {}),
});

export const text = (value: string, marks: JSONContent["marks"] = []): JSONContent[] =>
  value ? [{ type: "text", text: value, ...(marks?.length ? { marks } : {}) }] : [];

export const safeLink = (href?: string) => href && /^(https?:\/\/|mailto:)/i.test(href.trim()) ? href.trim() : undefined;
