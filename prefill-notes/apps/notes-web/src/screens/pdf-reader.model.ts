import type { PdfMark } from "../notes/files";

export type Tool = "text" | "highlight" | "pen" | "note" | "erase";
export const COLORS = ["#ffe066", "#8ce99a", "#74c0fc", "#ffa8a8", "#d0bfff"];
export const INKS = ["#e03131", "#1971c2", "#2f9e44", "#000000"];
export const TOOLS: { tool: Tool; label: string; key: string }[] = [
  { tool: "text", label: "Select text", key: "V" },
  { tool: "highlight", label: "Highlight", key: "H" },
  { tool: "pen", label: "Pen", key: "P" },
  { tool: "note", label: "Note", key: "N" },
  { tool: "erase", label: "Erase", key: "E" },
];
export const id = () => crypto.randomUUID();

export type Marks = {
  all: PdfMark[];
  add: (m: PdfMark) => void;
  remove: (id: string) => void;
  setNote: (id: string, text: string) => void;
};
