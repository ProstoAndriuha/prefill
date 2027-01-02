import type { JSONContent } from "@tiptap/core";
import { type Align } from "./document-import.primitives.ts";
import { descendants, attr, type XmlElement, named, qattr } from "./document-import.xml.ts";
import { parseVmlWidthPx } from "./document-import.page.ts";
import type { WordContext, WordParser } from "./document-import.word-context.ts";

export function extractImagesFromDrawing(context: WordContext, _parser: WordParser, el: XmlElement, paraAlign?: Align): JSONContent[] {
    const out: JSONContent[] = [];
    // Respect AlternateContent: only inspect Choice if present.
    const rootNodes = el.localName === "AlternateContent"
      ? [named(el, "Choice") ?? named(el, "Fallback")].filter((n): n is XmlElement => !!n)
      : [el];
    for (const scope of rootNodes) {
      for (const blip of descendants(scope, "blip")) {
        const rid = qattr(blip, "r:embed") ?? qattr(blip, "r:link");
        const src = rid && context.images.get(rid);
        if (!src) continue;
        // Look up nearest wp:inline / wp:anchor parent indirectly via scope descendants
        const ext = descendants(scope, "extent")[0];
        const cx = Number(attr(ext, "cx") ?? NaN);
        const width = Number.isFinite(cx) && cx > 0 ? Math.max(24, Math.min(720, Math.round(cx / 9525))) : undefined;
        const docPr = descendants(scope, "docPr")[0];
        const cNvPr = descendants(scope, "cNvPr")[0];
        const alt = (attr(docPr, "descr") || attr(cNvPr, "descr") || attr(docPr, "name") || attr(cNvPr, "name") || "").trim() || undefined;
        const attrs: Record<string, unknown> = { src };
        if (alt) attrs.alt = alt;
        if (width) attrs.width = width;
        if (paraAlign === "left" || paraAlign === "center" || paraAlign === "right") attrs.align = paraAlign;
        out.push({ type: "docImage", attrs });
        break; // Avoid duplicate blips from nested fallback inside same drawing.
      }
    }
    return out;
  }

export function extractImagesFromPict(context: WordContext, _parser: WordParser, el: XmlElement, paraAlign?: Align): JSONContent[] {
    const out: JSONContent[] = [];
    const shapes = descendants(el, "shape");
    const targetShapes = shapes.length ? shapes : [el];
    for (const shape of targetShapes) {
      const imgData = descendants(shape, "imagedata")[0];
      if (!imgData) continue;
      const rid = qattr(imgData, "r:id") ?? qattr(imgData, "r:href");
      const src = rid && context.images.get(rid);
      if (!src) continue;
      const width = parseVmlWidthPx(attr(shape, "style"));
      const alt = (qattr(imgData, "o:title") || attr(shape, "alt") || "").trim() || undefined;
      const attrs: Record<string, unknown> = { src };
      if (alt) attrs.alt = alt;
      if (width) attrs.width = width;
      if (paraAlign === "left" || paraAlign === "center" || paraAlign === "right") attrs.align = paraAlign;
      out.push({ type: "docImage", attrs });
    }
    return out;
  }
