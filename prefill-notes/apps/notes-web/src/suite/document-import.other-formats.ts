import type { JSONContent } from "@tiptap/core";
import { parseXml, descendants, attr, named, type XmlNode, type XmlElement, children } from "./document-import.xml.ts";
import { type Mark, MAX_NODES, text, safeLink, paragraph, MAX_XML, type TextTransform } from "./document-import.primitives.ts";
import { formatMark, addMark, mergeDocTextFormat, parseCssColor } from "./document-import.text.ts";

export function odt(parts: Map<string, string>): JSONContent {
  const doc = parseXml(parts.get("content.xml")!);
  const body = descendants(doc, "text")[0];
  if (!body) throw Error("ODT text body is missing.");
  const styles = new Map<string, { parent?: string; marks: Mark[]; align?: string }>();
  const listKinds = new Map<string, "bulletList" | "orderedList">();
  for (const source of [parts.get("styles.xml"), parts.get("content.xml")]) {
    if (!source) continue;
    const d = parseXml(source);
    for (const el of descendants(d, "style")) {
      const name = attr(el, "name");
      if (!name) continue;
      const p = named(el, "text-properties");
      const para = named(el, "paragraph-properties");
      let marks: Mark[] = [];
      if (attr(p, "font-weight") === "bold") marks.push({ type: "bold" });
      if (attr(p, "font-style") === "italic") marks.push({ type: "italic" });
      if (attr(p, "text-underline-style") && attr(p, "text-underline-style") !== "none") marks.push({ type: "underline" });
      if (attr(p, "text-line-through-style") && attr(p, "text-line-through-style") !== "none") marks.push({ type: "strike" });
      marks = [...marks, ...formatMark({
        fontFamily: attr(p, "font-family") ?? "",
        fontSize: attr(p, "font-size") ?? "",
        color: attr(p, "color") ?? "",
        backgroundColor: attr(p, "background-color") ?? "",
      })];
      const align = attr(para, "text-align");
      styles.set(name, {
        parent: attr(el, "parent-style-name"),
        marks,
        align: align === "start" ? "left" : align === "end" ? "right" : align,
      });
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
    return {
      marks: [...parent.marks.filter((m) => !s.marks.some((n) => n.type === m.type)), ...s.marks],
      align: s.align ?? parent.align,
    };
  }
  let count = 0;
  function tick(depth: number) {
    if (++count > MAX_NODES || depth > 64) throw Error("Document is too complex.");
  }
  function inline(el: XmlNode, marks: Mark[], depth: number): JSONContent[] {
    tick(depth);
    if (el.nodeType === 3) return text(el.textContent ?? "", marks);
    const tag = el.localName;
    if (tag === "s") return text(" ".repeat(Math.max(1, Math.min(1000, Number(attr(el, "c")) || 1))), marks);
    if (tag === "tab") return text("\t", marks);
    if (tag === "line-break") return [{ type: "hardBreak" }];
    if (["annotation", "change-start", "change-end", "frame"].includes(tag)) return [];
    const styled = style(attr(el, "style-name")).marks;
    let next = [...marks.filter((m) => !styled.some((n) => n.type === m.type)), ...styled];
    if (tag === "a") {
      const href = safeLink(attr(el, "href"));
      if (href) next = addMark(next, "link", { href });
    }
    return el.childNodes.flatMap((c) => inline(c, next, depth + 1));
  }
  function block(e: XmlElement, depth: number, inheritedList?: "bulletList" | "orderedList"): JSONContent[] {
    tick(depth);
    const tag = e.localName;
    if (tag === "p" || tag === "h") {
      const s = style(attr(e, "style-name"));
      const content = e.childNodes.flatMap((c) => inline(c, s.marks, depth + 1));
      const attrs = s.align && ["left", "right", "center", "justify"].includes(s.align) ? { textAlign: s.align } : {};
      return [
        tag === "h"
          ? { type: "heading", attrs: { ...attrs, level: Math.max(1, Math.min(6, Number(attr(e, "outline-level")) || 1)) }, content }
          : paragraph(content, attrs),
      ];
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
      const rows = children(e)
        .filter((r) => r.localName === "table-row" || r.localName === "table-header-rows")
        .flatMap((r) => (r.localName === "table-row" ? [r] : children(r).filter((c) => c.localName === "table-row")));
      const content = rows
        .map((r) => ({
          type: "tableRow",
          content: children(r).filter((c) => c.localName === "table-cell").map((c) => {
            const inside = children(c).flatMap((x) => block(x, depth + 1));
            return { type: "tableCell", content: inside.length ? inside : [paragraph()] };
          }),
        }))
        .filter((r) => r.content.length);
      return content.length ? [{ type: "table", content }] : [];
    }
    if (["section", "text"].includes(tag)) return children(e).flatMap((c) => block(c, depth + 1));
    return [];
  }
  const content = block(body, 0);
  return { type: "doc", content: content.length ? content : [paragraph()] };
}

// --- HTML Parser ---
export function html(source: string, warn?: (message: string) => void): JSONContent {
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
    const el = node as HTMLElement;
    const tag = el.localName;
    if (["script", "style", "iframe", "object", "embed", "svg", "math", "template"].includes(tag)) return [];
    if (tag === "br") return [{ type: "hardBreak" }];
    let next = marks;
    const types: Record<string, string> = {
      b: "bold", strong: "bold", i: "italic", em: "italic", u: "underline",
      s: "strike", del: "strike", code: "code", sup: "superscript", sub: "subscript",
    };
    if (types[tag]) next = addMark(next, types[tag]);
    if (tag === "mark") {
      next = mergeDocTextFormat(next, { backgroundColor: "#fff59d" });
    }
    if (tag === "a") {
      const href = safeLink(el.getAttribute("href") ?? undefined);
      if (href) next = addMark(next, "link", { href });
    }
    const css = el.style;
    if (css) {
      if (css.fontWeight === "bold" || Number(css.fontWeight) >= 600) next = addMark(next, "bold");
      if (css.fontStyle === "italic") next = addMark(next, "italic");
      if (css.textDecoration.includes("underline")) next = addMark(next, "underline");
      if (css.textDecoration.includes("line-through")) next = addMark(next, "strike");
      if (css.verticalAlign === "super") next = addMark(next, "superscript");
      if (css.verticalAlign === "sub") next = addMark(next, "subscript");
      const textTransform = ["uppercase", "lowercase", "capitalize"].includes(css.textTransform)
        ? (css.textTransform as TextTransform)
        : css.fontVariant === "small-caps"
          ? "small-caps"
          : undefined;
      next = mergeDocTextFormat(next, {
        fontFamily: css.fontFamily || undefined,
        fontSize: css.fontSize || undefined,
        color: parseCssColor(css.color),
        backgroundColor: parseCssColor(css.backgroundColor),
        textTransform,
      });
    }
    return Array.from(el.childNodes).flatMap((c) => inline(c, next, depth + 1));
  }
  const blockTags = new Set(["p", "div", "section", "article", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "blockquote", "pre", "hr"]);
  function blocks(nodes: Node[], depth: number): JSONContent[] {
    tick(depth);
    const out: JSONContent[] = [];
    let pending: JSONContent[] = [];
    const flush = () => {
      if (pending.some((c) => c.type !== "text" || c.text?.trim())) out.push(paragraph(pending));
      pending = [];
    };
    const htmlChildren = (el: HTMLElement) => Array.from(el.children) as HTMLElement[];
    for (const n of nodes) {
      const el = n.nodeType === 1 ? (n as HTMLElement) : null;
      if (!el || !blockTags.has(el.localName)) {
        pending.push(...inline(n, [], depth + 1));
        continue;
      }
      flush();
      const tag = el.localName;
      if (tag === "ul" || tag === "ol") {
        const items = htmlChildren(el).filter((c) => c.localName === "li").map((li) => {
          const content = blocks(Array.from(li.childNodes), depth + 1);
          if (content[0]?.type !== "paragraph") content.unshift(paragraph());
          return { type: "listItem", content };
        });
        if (items.length) out.push({ type: tag === "ul" ? "bulletList" : "orderedList", content: items });
      } else if (tag === "table") {
        const trs = Array.from(el.querySelectorAll("tr"));
        const rows = trs.map((row) => ({
          type: "tableRow",
          content: htmlChildren(row).filter((c) => c.localName === "td" || c.localName === "th").map((c) => {
            const content = blocks(Array.from(c.childNodes), depth + 1);
            const cellAttrs: Record<string, unknown> = {};
            const cs = Number(c.getAttribute("colspan") ?? 1);
            if (Number.isFinite(cs) && cs > 1) cellAttrs.colspan = Math.round(cs);
            const rs = Number(c.getAttribute("rowspan") ?? 1);
            if (Number.isFinite(rs) && rs > 1) cellAttrs.rowspan = Math.round(rs);
            const bg = parseCssColor(c.style.backgroundColor);
            if (bg) cellAttrs.backgroundColor = bg;
            const va = c.style.verticalAlign;
            if (va === "top" || va === "middle" || va === "bottom") cellAttrs.verticalAlign = va;
            return {
              type: c.localName === "th" ? "tableHeader" : "tableCell",
              ...(Object.keys(cellAttrs).length ? { attrs: cellAttrs } : {}),
              content: content.length ? content : [paragraph()],
            };
          }),
        })).filter((r) => r.content.length);
        const tableAttrs: Record<string, unknown> = {};
        if (el.style.border === "none" || el.style.borderWidth === "0px" || el.getAttribute("border") === "0") {
          tableAttrs.borderStyle = "none";
        }
        if (rows.length) out.push({ type: "table", ...(Object.keys(tableAttrs).length ? { attrs: tableAttrs } : {}), content: rows });
      } else if (tag === "blockquote") {
        const content = blocks(Array.from(el.childNodes), depth + 1);
        if (content.length) out.push({ type: "blockquote", content });
      } else if (tag === "pre") {
        const value = el.textContent ?? "";
        out.push({ type: "codeBlock", ...(value ? { content: text(value) } : {}) });
      } else if (tag === "hr") out.push({ type: "horizontalRule" });
      else if ((tag === "div" || tag === "section" || tag === "article") && htmlChildren(el).some((c) => blockTags.has(c.localName))) {
        out.push(...blocks(Array.from(el.childNodes), depth + 1));
      } else {
        const content = Array.from(el.childNodes).flatMap((c) => inline(c, [], depth + 1));
        const rawAlign = el.style.textAlign || el.getAttribute("align") || "";
        const align = rawAlign === "start" ? "left" : rawAlign === "end" ? "right" : rawAlign;
        const attrs: Record<string, unknown> = {};
        if (["left", "center", "right", "justify"].includes(align)) attrs.textAlign = align;
        const bg = parseCssColor(el.style.backgroundColor);
        if (bg) attrs.backgroundColor = bg;
        out.push(
          /^h[1-6]$/.test(tag)
            ? { type: "heading", attrs: { ...attrs, level: Math.min(6, Math.max(1, Number(tag[1]))) }, content }
            : paragraph(content, attrs),
        );
      }
    }
    flush();
    return out;
  }
  const content = blocks(Array.from(template.content.childNodes), 0);
  return { type: "doc", content: content.length ? content : [paragraph()] };
}
