import type { Editor } from "@tiptap/react";
import { PRESET_FONTS } from "./docs-ui";
import { parseLengthPt } from "./docs-format";
import { updateTextFormat, type DocTextFormatAttrs } from "./docs-extensions";
import type { useDocsChrome } from "./useDocsChrome";

export function documentFormatting(editor: Editor, chrome: ReturnType<typeof useDocsChrome>, currentFontSizeAttr: string) {
  const { sizeInput, setSizeInput } = chrome;
  const active = {
    h1: editor.isActive("heading", { level: 1 }),
    h2: editor.isActive("heading", { level: 2 }),
    h3: editor.isActive("heading", { level: 3 }),
    h4: editor.isActive("heading", { level: 4 }),
    anyHeading: editor.isActive("heading"),
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    underline: editor.isActive("underline"),
    strike: editor.isActive("strike"),
    superscript: editor.isActive("superscript"),
    subscript: editor.isActive("subscript"),
    code: editor.isActive("code"),
    bullets: editor.isActive("bulletList"),
    numbered: editor.isActive("orderedList"),
    tasks: editor.isActive("taskList"),
    quote: editor.isActive("blockquote"),
    link: editor.isActive("link"),
    table: editor.isActive("table"),
  };
  const canUndo = editor.can().chain().undo().run();
  const canRedo = editor.can().chain().redo().run();

  // Skip empty headings in Outline!
  const headings: { text: string; pos: number; level: number }[] = [];
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name === "heading" && n.textContent.trim().length > 0) {
      headings.push({ text: n.textContent.trim(), pos, level: n.attrs.level });
    }
  });

  const chain = () => editor.chain().focus();
  const textFormat = editor.getAttributes("docTextFormat") as DocTextFormatAttrs;
  const currentFont = textFormat.fontFamily ?? "";
  const fontOptions = currentFont && !PRESET_FONTS.some((f) => f.toLowerCase() === currentFont.toLowerCase())
    ? [currentFont, ...PRESET_FONTS]
    : PRESET_FONTS;

  const paraType = active.anyHeading ? "heading" : "paragraph";
  const paraAttrs = editor.getAttributes(paraType) as Record<string, unknown>;
  const currentAlign = (typeof paraAttrs.textAlign === "string" ? paraAttrs.textAlign : "left") as "left" | "center" | "right" | "justify";
  const currentLineHeight = typeof paraAttrs.lineHeight === "string" ? paraAttrs.lineHeight : "";
  const hasSpaceBefore = parseLengthPt(typeof paraAttrs.spaceBefore === "string" ? paraAttrs.spaceBefore : null) > 0;
  const hasSpaceAfter = parseLengthPt(typeof paraAttrs.spaceAfter === "string" ? paraAttrs.spaceAfter : null) > 0;

  const currentLinkHref = active.link ? (editor.getAttributes("link").href as string | undefined) : undefined;
  const tableBorderStyle = active.table ? ((editor.getAttributes("table") as { borderStyle?: string }).borderStyle ?? "default") : "default";
  const cellFill = active.table ? ((editor.getAttributes("tableCell").backgroundColor || editor.getAttributes("tableHeader").backgroundColor || "") as string) : "";

  const applyFontSize = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      updateTextFormat(editor, { fontSize: null });
      return;
    }
    const n = parseFloat(trimmed);
    if (!Number.isFinite(n)) return;
    const clamped = Math.max(4, Math.min(144, Math.round(n * 2) / 2));
    setSizeInput(String(clamped));
    updateTextFormat(editor, { fontSize: `${clamped}pt` });
  };

  const stepFontSize = (delta: number) => {
    const current = parseFloat(sizeInput) || parseFloat(currentFontSizeAttr) || 11;
    const next = Math.max(4, Math.min(144, Math.round((current + delta) * 2) / 2));
    setSizeInput(String(next));
    updateTextFormat(editor, { fontSize: `${next}pt` });
  };

  const align = (value: "left" | "center" | "right" | "justify") => {
    chain().updateAttributes("paragraph", { textAlign: value }).updateAttributes("heading", { textAlign: value }).run();
  };

  const setParaAttr = (attrs: Record<string, unknown>) => {
    chain().updateAttributes("paragraph", attrs).updateAttributes("heading", attrs).run();
  };

  const stepIndent = (deltaPt: number) => {
    if (active.tasks) {
      if (deltaPt > 0) chain().sinkListItem("taskItem").run();
      else chain().liftListItem("taskItem").run();
      return;
    }
    if (active.bullets || active.numbered) {
      if (deltaPt > 0) chain().sinkListItem("listItem").run();
      else chain().liftListItem("listItem").run();
      return;
    }
    const currentPt = parseLengthPt(typeof paraAttrs.indentLeft === "string" ? paraAttrs.indentLeft : null);
    const nextPt = Math.max(0, Math.min(360, currentPt + deltaPt));
    setParaAttr({ indentLeft: nextPt > 0 ? `${nextPt}pt` : null });
  };

  const clearFormatting = () => {
    chain()
      .unsetAllMarks()
      .updateAttributes("paragraph", {
        textAlign: null,
        lineHeight: null,
        spaceBefore: null,
        spaceAfter: null,
        indentLeft: null,
        indentRight: null,
        firstLineIndent: null,
        borderTop: null,
        borderBottom: null,
        backgroundColor: null,
        tabSplit: false,
      })
      .updateAttributes("heading", {
        textAlign: null,
        lineHeight: null,
        spaceBefore: null,
        spaceAfter: null,
        indentLeft: null,
        indentRight: null,
        firstLineIndent: null,
        borderTop: null,
        borderBottom: null,
        backgroundColor: null,
        tabSplit: false,
      })
      .run();
  };

  const styleValue = active.h1 ? "h1" : active.h2 ? "h2" : active.h3 ? "h3" : active.h4 ? "h4" : active.quote ? "quote" : "p";
  const applyBlockStyle = (v: string) => {
    if (v === "p") chain().setParagraph().run();
    else if (v === "h1") chain().setHeading({ level: 1 }).run();
    else if (v === "h2") chain().setHeading({ level: 2 }).run();
    else if (v === "h3") chain().setHeading({ level: 3 }).run();
    else if (v === "h4") chain().setHeading({ level: 4 }).run();
    else if (v === "quote") chain().toggleBlockquote().run();
  };

  return {
    active,
    canUndo,
    canRedo,
    headings,
    chain,
    textFormat,
    currentFont,
    fontOptions,
    paraType,
    paraAttrs,
    currentAlign,
    currentLineHeight,
    hasSpaceBefore,
    hasSpaceAfter,
    currentLinkHref,
    tableBorderStyle,
    cellFill,
    applyFontSize,
    stepFontSize,
    align,
    setParaAttr,
    stepIndent,
    clearFormatting,
    styleValue,
    applyBlockStyle,
  };
}
