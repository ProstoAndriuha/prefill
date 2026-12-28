import { unzipSync, type UnzipFileInfo } from "fflate";
import type { JSONContent } from "@tiptap/core";
import { importLimit, validateWorkspaceFile } from "./import-formats.ts";

const MAX_FILE = importLimit;
const MAX_XML = 16 * 1024 * 1024;
const MAX_NODES = 150000;
const paragraph = (content: JSONContent[] = []): JSONContent => ({ type: "paragraph", ...(content.length ? { content } : {}) });
const text = (value: string, marks: JSONContent["marks"] = []): JSONContent[] =>
  value ? [{ type: "text", text: value, ...(marks?.length ? { marks } : {}) }] : [];
const children = (el: Element) => Array.from(el.children);
const named = (el: Element | undefined, name: string) => el ? children(el).find((c) => c.localName === name) : undefined;
const attr = (el: Element | undefined, name: string) =>
  el ? Array.from(el.attributes).find((a) => a.localName === name)?.value : undefined;
const descendants = (el: Element | Document, name: string) =>
  Array.from(el.getElementsByTagName("*")).filter((c) => c.localName === name);
const safeLink = (href?: string) => href && /^(https?:\/\/|mailto:)/i.test(href.trim()) ? href.trim() : undefined;

function xml(source: string): Document {
  if (source.length > MAX_XML || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) throw Error("Unsafe or oversized XML.");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw Error("Invalid document XML.");
  return doc;
}

/** Only inflate required entries, with a bound on declared uncompressed sizes. */
export function documentParts(bytes: Uint8Array, format: "docx" | "odt", warn?: (message: string) => void) {
  if (bytes.byteLength > MAX_FILE) throw Error("Document exceeds the 10 MB limit.");
  const wanted = format === "docx"
    ? new Set(["word/document.xml", "word/styles.xml", "word/numbering.xml", "word/_rels/document.xml.rels"])
    : new Set(["content.xml", "styles.xml"]);
  let count = 0, total = 0;
  let media = false;
  const seen = new Set<string>();
  const parts = unzipSync(bytes, { filter: (f: UnzipFileInfo) => {
    if (++count > 5000) throw Error("Too many entries in the document.");
    if (/^(?:word\/media\/|Pictures\/)/i.test(f.name)) media = true;
    if (!wanted.has(f.name)) return false;
    if (seen.has(f.name)) throw Error("Duplicate document entry.");
    seen.add(f.name);
    total += f.originalSize;
    if (f.originalSize > MAX_XML || total > MAX_XML * 2) throw Error("Document expands beyond the size limit.");
    return true;
  } });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const result = new Map<string, string>();
  for (const [name, value] of Object.entries(parts)) {
    if (value.length > MAX_XML) throw Error("Document expands beyond the size limit.");
    result.set(name, decoder.decode(value));
  }
  if (!result.has(format === "docx" ? "word/document.xml" : "content.xml")) throw Error("This file is not a valid " + format.toUpperCase() + " document.");
  if (media) warn?.("Embedded images and media were omitted.");
  return result;
}

type Mark = NonNullable<JSONContent["marks"]>[number];
type ListBlock = { node: JSONContent; list?: { kind: "bulletList" | "orderedList"; level: number } };
function withLists(blocks: ListBlock[]): JSONContent[] {
  let i = 0;
  function list(level: number, kind: "bulletList" | "orderedList"): JSONContent {
    const items: JSONContent[] = [];
    while (i < blocks.length) {
      const b = blocks[i];
      if (!b.list || b.list.level < level || (b.list.level === level && b.list.kind !== kind)) break;
      if (b.list.level > level) {
        if (!items.length) break;
        items[items.length - 1].content!.push(list(b.list.level, b.list.kind));
      } else {
        i++;
        const content = b.node.type === "paragraph" ? [b.node] : [paragraph([...(b.node.content ?? [])])];
        items.push({ type: "listItem", content });
      }
    }
    return { type: kind, content: items };
  }
  const out: JSONContent[] = [];
  while (i < blocks.length) {
    const b = blocks[i];
    if (b.list) out.push(list(b.list.level, b.list.kind));
    else { out.push(b.node); i++; }
  }
  return out;
}

function formatMark(attrs: Record<string, string>): Mark[] {
  const clean: Record<string, string> = {};
  if (attrs.fontFamily && /^[\w .-]{1,60}$/.test(attrs.fontFamily)) clean.fontFamily = attrs.fontFamily;
  if (attrs.fontSize && /^(?:[6-9]|[1-6]\d|7[0-2])pt$/.test(attrs.fontSize)) clean.fontSize = attrs.fontSize;
  if (attrs.color && /^#[\da-f]{6}$/i.test(attrs.color)) clean.color = attrs.color;
  return Object.keys(clean).length ? [{ type: "docTextFormat", attrs: clean }] : [];
}
function addMark(marks: Mark[], type: string, attrs?: Record<string, unknown>): Mark[] {
  return [...marks.filter((m) => m.type !== type), { type, ...(attrs ? { attrs } : {}) }];
}

function docx(parts: Map<string, string>): JSONContent {
  const doc = xml(parts.get("word/document.xml")!);
  const body = descendants(doc, "body")[0];
  if (!body) throw Error("Document body is missing.");
  const styles = new Map<string, string>();
  if (parts.has("word/styles.xml")) {
    for (const s of descendants(xml(parts.get("word/styles.xml")!), "style")) {
      const id = attr(s, "styleId"), name = attr(named(s, "name")!, "val");
      if (id && name) styles.set(id, name);
    }
  }
  const numbering = new Map<string, "bulletList" | "orderedList">();
  if (parts.has("word/numbering.xml")) {
    const numberingDoc = xml(parts.get("word/numbering.xml")!);
    const abstract = new Map<string, Element>();
    for (const a of descendants(numberingDoc, "abstractNum")) abstract.set(attr(a, "abstractNumId") ?? "", a);
    for (const n of descendants(numberingDoc, "num")) {
      const id = attr(n, "numId"), ref = attr(named(n, "abstractNumId"), "val");
      const a = ref && abstract.get(ref);
      const fmt = a && attr(named(descendants(a, "lvl")[0], "numFmt"), "val");
      if (id) numbering.set(id, fmt === "bullet" ? "bulletList" : "orderedList");
    }
  }
  const links = new Map<string, string>();
  if (parts.has("word/_rels/document.xml.rels")) {
    for (const rel of descendants(xml(parts.get("word/_rels/document.xml.rels")!), "Relationship")) {
      const href = safeLink(attr(rel, "Target")), id = attr(rel, "Id");
      if (href && id) links.set(id, href);
    }
  }
  let visited = 0;
  function inline(el: Element, marks: Mark[] = [], depth = 0): JSONContent[] {
    if (++visited > MAX_NODES || depth > 64) throw Error("Document is too complex.");
    const tag = el.localName;
    if (tag === "t") return text(el.textContent ?? "", marks);
    if (tag === "br" || tag === "cr") return [{ type: "hardBreak" }];
    if (tag === "tab") return text("\t", marks);
    if (["rPr", "pPr", "del", "instrText", "drawing", "object"].includes(tag)) return [];
    let next = marks;
    if (tag === "r") {
      const rp = named(el, "rPr");
      if (rp) {
        for (const [tagName, type] of [["b", "bold"], ["i", "italic"], ["u", "underline"], ["strike", "strike"]] as const) {
          const v = named(rp, tagName);
          if (v && !["0", "false", "none"].includes(attr(v, "val") ?? "")) next = addMark(next, type);
        }
        const color = attr(named(rp, "color"), "val"), size = attr(named(rp, "sz"), "val");
        const family = attr(named(rp, "rFonts"), "ascii");
        next = [...next, ...formatMark({ ...(color ? { color: "#" + color } : {}), ...(size && /^\d+$/.test(size) ? { fontSize: Number(size) / 2 + "pt" } : {}), ...(family ? { fontFamily: family } : {}) })];
      }
    }
    if (tag === "hyperlink") {
      const href = links.get(attr(el, "id") ?? "");
      if (href) next = addMark(next, "link", { href });
    }
    return children(el).flatMap((c) => inline(c, next, depth + 1));
  }
  function block(el: Element, depth = 0): ListBlock | null {
    if (++visited > MAX_NODES || depth > 64) throw Error("Document is too complex.");
    if (el.localName === "p") {
      const pp = named(el, "pPr"), style = pp && attr(named(pp, "pStyle"), "val");
      const heading = /(?:heading|titre)\s*([1-6])/i.exec(styles.get(style ?? "") ?? style ?? "") ??
        /(?:heading|titre)\s*([1-6])/i.exec(style ?? "");
      const content = inline(el);
      const align = pp && attr(named(pp, "jc"), "val");
      const attrs = align && ["left", "center", "right", "justify", "both"].includes(align)
        ? { textAlign: align === "both" ? "justify" : align } : {};
      const node = heading ? { type: "heading", attrs: { ...attrs, level: Math.min(3, Number(heading[1])) }, content } : { ...paragraph(content), attrs };
      const np = pp && named(pp, "numPr");
      const id = np && attr(named(np, "numId"), "val");
      const level = np && Number(attr(named(np, "ilvl"), "val") ?? 0);
      return { node, ...(id ? { list: { kind: numbering.get(id) ?? "bulletList", level: Math.max(0, Math.min(8, Number.isFinite(level) ? level! : 0)) } } : {}) };
    }
    if (el.localName === "tbl") {
      const rows = children(el).filter((c) => c.localName === "tr").map((r) => ({
        type: "tableRow", content: children(r).filter((c) => c.localName === "tc").map((cell) => {
          const content = blocks(cell, depth + 1);
          return { type: "tableCell", content: content.length ? content : [paragraph()] };
        }),
      })).filter((r) => r.content.length);
      return rows.length ? { node: { type: "table", content: rows } } : null;
    }
    return null;
  }
  function blocks(el: Element, depth = 0): JSONContent[] {
    return withLists(children(el).map((c) => block(c, depth)).filter((v): v is ListBlock => !!v));
  }
  return { type: "doc", content: blocks(body) };
}

function odt(parts: Map<string, string>): JSONContent {
  const doc = xml(parts.get("content.xml")!);
  const body = descendants(doc, "text")[0];
  if (!body) throw Error("ODT text body is missing.");
  const styles = new Map<string, { parent?: string; marks: Mark[]; align?: string }>();
  const listKinds = new Map<string, "bulletList" | "orderedList">();
  for (const source of [parts.get("styles.xml"), parts.get("content.xml")]) {
    if (!source) continue;
    const d = xml(source);
    for (const el of descendants(d, "style")) {
      const name = attr(el, "name");
      if (!name) continue;
      const p = named(el, "text-properties"), para = named(el, "paragraph-properties");
      let marks: Mark[] = [];
      if (attr(p, "font-weight") === "bold") marks.push({ type: "bold" });
      if (attr(p, "font-style") === "italic") marks.push({ type: "italic" });
      if (attr(p, "text-underline-style") && attr(p, "text-underline-style") !== "none") marks.push({ type: "underline" });
      if (attr(p, "text-line-through-style") && attr(p, "text-line-through-style") !== "none") marks.push({ type: "strike" });
      marks = [...marks, ...formatMark({ fontFamily: attr(p, "font-family") ?? "", fontSize: attr(p, "font-size") ?? "", color: attr(p, "color") ?? "" })];
      const align = attr(para, "text-align");
      styles.set(name, { parent: attr(el, "parent-style-name"), marks, align: align === "start" ? "left" : align === "end" ? "right" : align });
    }
    for (const el of descendants(d, "list-style")) {
      const name = attr(el, "name");
      if (name) listKinds.set(name, named(el, "list-level-style-number") ? "orderedList" : "bulletList");
    }
  }
  function style(name?: string, seen = new Set<string>()): { marks: Mark[]; align?: string } {
    if (!name || seen.has(name) || seen.size > 32) return { marks: [] };
    seen.add(name);
    const s = styles.get(name);
    if (!s) return { marks: [] };
    const parent = style(s.parent, seen);
    return { marks: [...parent.marks.filter((m) => !s.marks.some((n) => n.type === m.type)), ...s.marks], align: s.align ?? parent.align };
  }
  let count = 0;
  function tick(depth: number) {
    if (++count > MAX_NODES || depth > 64) throw Error("Document is too complex.");
  }
  function inline(el: Node, marks: Mark[], depth: number): JSONContent[] {
    tick(depth);
    if (el.nodeType === 3) return text(el.textContent ?? "", marks);
    if (el.nodeType !== 1) return [];
    const e = el as Element, tag = e.localName;
    if (tag === "s") return text(" ".repeat(Math.max(1, Math.min(1000, Number(attr(e, "c")) || 1))), marks);
    if (tag === "tab") return text("\t", marks);
    if (tag === "line-break") return [{ type: "hardBreak" }];
    if (["annotation", "change-start", "change-end", "frame"].includes(tag)) return [];
    const styled = style(attr(e, "style-name")).marks;
    let next = [...marks.filter((m) => !styled.some((n) => n.type === m.type)), ...styled];
    if (tag === "a") {
      const href = safeLink(attr(e, "href"));
      if (href) next = addMark(next, "link", { href });
    }
    return Array.from(e.childNodes).flatMap((c) => inline(c, next, depth + 1));
  }
  function block(e: Element, depth: number, inheritedList?: "bulletList" | "orderedList"): JSONContent[] {
    tick(depth);
    const tag = e.localName;
    if (tag === "p" || tag === "h") {
      const s = style(attr(e, "style-name"));
      const content = Array.from(e.childNodes).flatMap((c) => inline(c, s.marks, depth + 1));
      const attrs = s.align && ["left", "right", "center", "justify"].includes(s.align) ? { textAlign: s.align } : {};
      return [tag === "h" ? { type: "heading", attrs: { ...attrs, level: Math.max(1, Math.min(3, Number(attr(e, "outline-level")) || 1)) }, content } : { ...paragraph(content), attrs }];
    }
    if (tag === "list") {
      const kind = listKinds.get(attr(e, "style-name") ?? "") ?? inheritedList ?? "bulletList";
      const items = children(e).filter((c) => c.localName === "list-item").map((item) => {
        const content = children(item).flatMap((c) => block(c, depth + 1, kind));
        if (content[0]?.type !== "paragraph") content.unshift(paragraph());
        return { type: "listItem", content };
      });
      return items.length ? [{ type: kind, content: items }] : [];
    }
    if (tag === "table") {
      const rows = children(e).filter((r) => r.localName === "table-row" || r.localName === "table-header-rows")
        .flatMap((r) => r.localName === "table-row" ? [r] : children(r).filter((c) => c.localName === "table-row"));
      const content = rows.map((r) => ({ type: "tableRow", content: children(r).filter((c) => c.localName === "table-cell").map((c) => {
        const inside = children(c).flatMap((x) => block(x, depth + 1));
        return { type: "tableCell", content: inside.length ? inside : [paragraph()] };
      }) })).filter((r) => r.content.length);
      return content.length ? [{ type: "table", content }] : [];
    }
    if (["section", "text"].includes(tag)) return children(e).flatMap((c) => block(c, depth + 1));
    return [];
  }
  const content = block(body, 0);
  return { type: "doc", content: content.length ? content : [paragraph()] };
}

function html(source: string, warn?: (message: string) => void): JSONContent {
  if (source.length > MAX_XML) throw Error("HTML is too large.");
  // Template contents stay inert. Only recognized nodes and safe links are copied.
  const template = document.createElement("template");
  template.innerHTML = source;
  if (template.content.querySelector("img, video, audio, svg, iframe, object, embed")) warn?.("Embedded images and media were omitted.");
  let count = 0;
  function tick(depth: number) {
    if (++count > MAX_NODES || depth > 64) throw Error("Document is too complex.");
  }
  function inline(node: Node, marks: Mark[], depth: number): JSONContent[] {
    tick(depth);
    if (node.nodeType === 3) return text((node.textContent ?? "").replace(/\s+/g, " "), marks);
    if (node.nodeType !== 1) return [];
    const el = node as HTMLElement, tag = el.localName;
    if (["script", "style", "iframe", "object", "embed", "svg", "math", "template"].includes(tag)) return [];
    if (tag === "br") return [{ type: "hardBreak" }];
    let next = marks;
    const types: Record<string, string> = { b: "bold", strong: "bold", i: "italic", em: "italic", u: "underline", s: "strike", del: "strike", code: "code" };
    if (types[tag]) next = addMark(next, types[tag]);
    if (tag === "a") {
      const href = safeLink(el.getAttribute("href") ?? undefined);
      if (href) next = addMark(next, "link", { href });
    }
    const css = el.style;
    if (css) {
      if (css.fontWeight === "bold" || Number(css.fontWeight) >= 600) next = addMark(next, "bold");
      if (css.fontStyle === "italic") next = addMark(next, "italic");
      if (css.textDecoration.includes("underline")) next = addMark(next, "underline");
      const color = /^#[\da-f]{6}$/i.test(css.color) ? css.color : undefined;
      const fmt = formatMark({ fontFamily: css.fontFamily.replace(/["']/g, ""), fontSize: css.fontSize, color: color ?? "" });
      if (fmt.length) next = [...next.filter((m) => m.type !== "docTextFormat"), ...fmt];
    }
    return Array.from(el.childNodes).flatMap((c) => inline(c, next, depth + 1));
  }
  const blockTags = new Set(["p", "div", "section", "article", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "blockquote", "pre", "hr"]);
  function blocks(nodes: Node[], depth: number): JSONContent[] {
    tick(depth);
    const out: JSONContent[] = [];
    let pending: JSONContent[] = [];
    const flush = () => { if (pending.some((c) => c.type !== "text" || c.text?.trim())) out.push(paragraph(pending)); pending = []; };
    for (const n of nodes) {
      const el = n.nodeType === 1 ? n as HTMLElement : null;
      if (!el || !blockTags.has(el.localName)) { pending.push(...inline(n, [], depth + 1)); continue; }
      flush();
      const tag = el.localName;
      if (tag === "ul" || tag === "ol") {
        const items = children(el).filter((c) => c.localName === "li").map((li) => {
          const content = blocks(Array.from(li.childNodes), depth + 1);
          if (content[0]?.type !== "paragraph") content.unshift(paragraph());
          return { type: "listItem", content };
        });
        if (items.length) out.push({ type: tag === "ul" ? "bulletList" : "orderedList", content: items });
      } else if (tag === "table") {
        const rows = descendants(el, "tr").map((row) => ({
          type: "tableRow", content: children(row).filter((c) => ["td", "th"].includes(c.localName)).map((c) => {
            const content = blocks(Array.from(c.childNodes), depth + 1);
            return { type: c.localName === "th" ? "tableHeader" : "tableCell", content: content.length ? content : [paragraph()] };
          }),
        })).filter((r) => r.content.length);
        if (rows.length) out.push({ type: "table", content: rows });
      } else if (tag === "blockquote") {
        const content = blocks(Array.from(el.childNodes), depth + 1);
        if (content.length) out.push({ type: "blockquote", content });
      } else if (tag === "pre") {
        const value = el.textContent ?? "";
        out.push({ type: "codeBlock", ...(value ? { content: text(value) } : {}) });
      } else if (tag === "hr") out.push({ type: "horizontalRule" });
      else if ((tag === "div" || tag === "section" || tag === "article") && children(el).some((c) => blockTags.has(c.localName))) {
        out.push(...blocks(Array.from(el.childNodes), depth + 1));
      } else {
        const content = Array.from(el.childNodes).flatMap((c) => inline(c, [], depth + 1));
        const align = el.style.textAlign;
        const attrs = ["left", "center", "right", "justify"].includes(align) ? { textAlign: align } : {};
        out.push(/^h[1-6]$/.test(tag) ? { type: "heading", attrs: { ...attrs, level: Math.min(3, Number(tag[1])) }, content } : { ...paragraph(content), attrs });
      }
    }
    flush();
    return out;
  }
  const content = blocks(Array.from(template.content.childNodes), 0);
  return { type: "doc", content: content.length ? content : [paragraph()] };
}

/** Parse locally into editable Tiptap content. No source markup is inserted into the page. */
export async function importDocument(file: File, warn?: (message: string) => void): Promise<JSONContent> {
  validateWorkspaceFile(file, "docs");
  const ext = file.name.split(".").at(-1)?.toLowerCase();
  if (ext === "docx" || ext === "odt") {
    const parts = documentParts(new Uint8Array(await file.arrayBuffer()), ext, warn);
    const doc = ext === "docx" ? docx(parts) : odt(parts);
    return doc.content?.length ? doc : { type: "doc", content: [paragraph()] };
  }
  if (ext === "html" || ext === "htm") return html(await file.text(), warn);
  if (ext === "md" || ext === "markdown") {
    const [{ MarkdownManager }, { default: StarterKit }, { TableKit }] = await Promise.all([
      import("@tiptap/markdown"), import("@tiptap/starter-kit"), import("@tiptap/extension-table"),
    ]);
    return new MarkdownManager({ extensions: [StarterKit.configure({ link: { openOnClick: false } }), TableKit] }).parse(await file.text());
  }
  if (ext === "txt") {
    const source = await file.text();
    return { type: "doc", content: source.split(/\r?\n/).map((line) => paragraph(text(line))) };
  }
  throw Error("Choose a DOCX, ODT, HTML or TXT file.");
}
