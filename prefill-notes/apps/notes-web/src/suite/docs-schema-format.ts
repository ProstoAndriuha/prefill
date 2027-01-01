import { Extension, Mark } from "@tiptap/core";
import { Table, TableCell, TableHeader } from "@tiptap/extension-table";
import { cssColorToHex, normalizeFontSize, normalizeFontFamily, safeStyleValue } from "./docs-format";

export type DocTextFormatKey = "fontFamily" | "fontSize" | "color" | "backgroundColor" | "textTransform";
export type DocTextFormatAttrs = Partial<Record<DocTextFormatKey, string | null>>;

function extractFormatFromElement(el: HTMLElement): DocTextFormatAttrs {
  const out: DocTextFormatAttrs = {};
  const family = normalizeFontFamily(el.style.fontFamily);
  if (family) out.fontFamily = family;
  const size = normalizeFontSize(el.style.fontSize);
  if (size) out.fontSize = size;
  const color = cssColorToHex(el.style.color);
  if (color) out.color = color;
  const bg = cssColorToHex(el.style.backgroundColor);
  if (bg) out.backgroundColor = bg;
  const tf = (el.style.textTransform || "").trim().toLowerCase();
  const fv = (el.style.fontVariant || "").trim().toLowerCase();
  if (tf === "uppercase" || tf === "lowercase" || tf === "capitalize") out.textTransform = tf;
  else if (fv.includes("small-caps")) out.textTransform = "small-caps";
  return out;
}

const FONT_FALLBACKS: Record<string, string> = {
  "eb garamond": '"EB Garamond", Garamond, "Apple Garamond", Baskerville, Georgia, serif',
  garamond: 'Garamond, "EB Garamond", "Apple Garamond", Baskerville, Georgia, serif',
  calibri: 'Calibri, "Carlito", "Helvetica Neue", Arial, sans-serif',
  cambria: 'Cambria, "Caladea", Georgia, serif',
  roboto: 'Roboto, "Helvetica Neue", Arial, sans-serif',
  lato: 'Lato, "Helvetica Neue", Arial, sans-serif',
  inter: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
};

function fontCssValue(family: string): string {
  const key = family.split(",")[0]?.trim().toLowerCase() ?? "";
  return FONT_FALLBACKS[key] ?? (family.includes(" ") && !family.includes(",") ? `"${family}"` : family);
}

export const DocTextFormat = Mark.create({
  name: "docTextFormat",
  addAttributes() {
    return {
      fontFamily: {
        default: null,
        parseHTML: (el: HTMLElement) => normalizeFontFamily(el.style.fontFamily),
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = normalizeFontFamily(attrs.fontFamily);
          return v ? { style: `font-family:${fontCssValue(v)}` } : {};
        },
      },
      fontSize: {
        default: null,
        parseHTML: (el: HTMLElement) => normalizeFontSize(el.style.fontSize),
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = normalizeFontSize(attrs.fontSize);
          return v ? { style: `font-size:${v}` } : {};
        },
      },
      color: {
        default: null,
        parseHTML: (el: HTMLElement) => cssColorToHex(el.style.color),
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = cssColorToHex(attrs.color);
          if (!v) return {};
          const r = parseInt(v.slice(1, 3), 16);
          const g = parseInt(v.slice(3, 5), 16);
          const b = parseInt(v.slice(5, 7), 16);
          const darkInk = r * 0.299 + g * 0.587 + b * 0.114 < 110;
          return darkInk ? { style: `color:${v}`, "data-doc-dark-ink": "true" } : { style: `color:${v}` };
        },
      },
      backgroundColor: {
        default: null,
        parseHTML: (el: HTMLElement) => cssColorToHex(el.style.backgroundColor),
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = cssColorToHex(attrs.backgroundColor);
          return v ? { style: `background-color:${v}` } : {};
        },
      },
      textTransform: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const tf = (el.style.textTransform || "").trim().toLowerCase();
          if (tf === "uppercase" || tf === "lowercase" || tf === "capitalize") return tf;
          if ((el.style.fontVariant || "").toLowerCase().includes("small-caps")) return "small-caps";
          return null;
        },
        renderHTML: (attrs: DocTextFormatAttrs) => {
          const v = attrs.textTransform;
          if (v === "small-caps") return { style: "font-variant:small-caps" };
          if (v === "uppercase" || v === "lowercase" || v === "capitalize") return { style: `text-transform:${v}` };
          return {};
        },
      },
    };
  },
  parseHTML() {
    return [
      { tag: "span[data-doc-format]" },
      {
        tag: "mark",
        getAttrs: (el) => {
          const extracted = extractFormatFromElement(el as HTMLElement);
          return { ...extracted, backgroundColor: extracted.backgroundColor ?? "#fef08a" };
        },
      },
      {
        tag: "span[style]",
        getAttrs: (el) => {
          const extracted = extractFormatFromElement(el as HTMLElement);
          return Object.keys(extracted).length ? extracted : false;
        },
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { ...HTMLAttributes, "data-doc-format": "" }, 0];
  },
});

/** Superscript (`Mod+.`) & Subscript (`Mod+,`) marks. */
export const Superscript = Mark.create({
  name: "superscript",
  excludes: "subscript",
  parseHTML: () => [
    { tag: "sup" },
    { style: "vertical-align", getAttrs: (v) => (v === "super" ? {} : false) },
  ],
  renderHTML: () => ["sup", 0],
  addKeyboardShortcuts() {
    return {
      "Mod-.": () => this.editor.commands.toggleMark(this.name),
    };
  },
});

export const Subscript = Mark.create({
  name: "subscript",
  excludes: "superscript",
  parseHTML: () => [
    { tag: "sub" },
    { style: "vertical-align", getAttrs: (v) => (v === "sub" ? {} : false) },
  ],
  renderHTML: () => ["sub", 0],
  addKeyboardShortcuts() {
    return {
      "Mod-,": () => this.editor.commands.toggleMark(this.name),
    };
  },
});

/** Paragraph & heading layout attributes matching document-import.ts schema contract. */
export const DocParagraphStyle = Extension.create({
  name: "docParagraphStyle",
  addGlobalAttributes() {
    const cssAttr = (attrName: string, cssProp: string) => ({
      default: null,
      parseHTML: (el: HTMLElement) => {
        const val = el.style.getPropertyValue(cssProp);
        if (!val) return null;
        if (cssProp === "background-color") return cssColorToHex(val);
        return safeStyleValue(val);
      },
      renderHTML: (attrs: Record<string, unknown>) => {
        const raw = typeof attrs[attrName] === "string" ? attrs[attrName] : null;
        if (!raw) return {};
        const val = cssProp === "background-color" ? cssColorToHex(raw) ?? safeStyleValue(raw) : safeStyleValue(raw);
        return val ? { style: `${cssProp}:${val}` } : {};
      },
    });
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (el: HTMLElement) => {
              const v = el.style.textAlign;
              return ["left", "center", "right", "justify"].includes(v) ? v : null;
            },
            renderHTML: (attrs: { textAlign?: string | null }) =>
              attrs.textAlign && ["left", "center", "right", "justify"].includes(attrs.textAlign)
                ? { style: `text-align:${attrs.textAlign}` }
                : {},
          },
          lineHeight: cssAttr("lineHeight", "line-height"),
          spaceBefore: cssAttr("spaceBefore", "margin-top"),
          spaceAfter: cssAttr("spaceAfter", "margin-bottom"),
          indentLeft: cssAttr("indentLeft", "margin-left"),
          indentRight: cssAttr("indentRight", "margin-right"),
          firstLineIndent: cssAttr("firstLineIndent", "text-indent"),
          borderBottom: cssAttr("borderBottom", "border-bottom"),
          borderTop: cssAttr("borderTop", "border-top"),
          backgroundColor: cssAttr("backgroundColor", "background-color"),
          tabSplit: {
            default: false,
            parseHTML: (el: HTMLElement) => el.getAttribute("data-tab-split") === "true",
            renderHTML: (attrs: { tabSplit?: boolean }) => (attrs.tabSplit ? { "data-tab-split": "true" } : {}),
          },
        },
      },
    ];
  },
});

/** Upgraded Table, TableCell, and TableHeader supporting borderless layouts & per-cell styling. */
function cellStyleAttributes() {
  const styleAttr = (key: string, cssProp: string, isColor = false) => ({
    default: null,
    parseHTML: (el: HTMLElement) => {
      const val = el.style.getPropertyValue(cssProp);
      if (!val) return null;
      return isColor ? cssColorToHex(val) : safeStyleValue(val);
    },
    renderHTML: (attrs: Record<string, unknown>) => {
      const raw = typeof attrs[key] === "string" ? attrs[key] : null;
      if (!raw) return {};
      const val = isColor ? cssColorToHex(raw) ?? safeStyleValue(raw) : safeStyleValue(raw);
      return val ? { style: `${cssProp}:${val}` } : {};
    },
  });
  return {
    backgroundColor: styleAttr("backgroundColor", "background-color", true),
    verticalAlign: styleAttr("verticalAlign", "vertical-align"),
    borderTop: styleAttr("borderTop", "border-top"),
    borderRight: styleAttr("borderRight", "border-right"),
    borderBottom: styleAttr("borderBottom", "border-bottom"),
    borderLeft: styleAttr("borderLeft", "border-left"),
  };
}

export const DocTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      borderStyle: {
        default: "default",
        parseHTML: (el: HTMLElement) => (el.getAttribute("data-border-style") === "none" ? "none" : "default"),
        renderHTML: (attrs: { borderStyle?: string }) => (attrs.borderStyle === "none" ? { "data-border-style": "none" } : {}),
      },
    };
  },
});

export const DocTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...cellStyleAttributes(),
    };
  },
});

export const DocTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      ...cellStyleAttributes(),
    };
  },
});
