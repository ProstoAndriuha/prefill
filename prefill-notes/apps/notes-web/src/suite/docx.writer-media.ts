import { type Preview, type MediaEntry, attr } from "./docx.format.ts";
import type { WriterContext, WordWriter } from "./docx.writer-context.ts";

export function registerMedia(context: WriterContext, _parser: WordWriter, key: Preview | string, bytes: Uint8Array, ext: string): MediaEntry {
    const found = context.mediaByKey.get(key);
    if (found) return found;
    const entry: MediaEntry = {
      id: `rId${context.nextId++}`,
      path: `media/image${context.mediaList.length + 1}.${ext}`,
      bytes,
      ext,
    };
    context.mediaByKey.set(key, entry);
    context.mediaList.push(entry);
    context.usedExtensions.add(ext);
    return entry;
  }

export function pictureXml(context: WriterContext, _parser: WordWriter, part: MediaEntry, widthPx: number, heightPx: number, name: string, align?: string): string {
    const size = `cx="${Math.round(widthPx * 9525)}" cy="${Math.round(heightPx * 9525)}"`;
    const id = ++context.drawingId;
    const pPr = align && ["left", "center", "right"].includes(align) ? `<w:pPr><w:jc w:val="${align}"/></w:pPr>` : "";
    return (
      `<w:p>${pPr}<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      `<wp:extent ${size}/><wp:docPr id="${id}" name="Preview ${id}" descr="${attr(name)}"/>` +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
      `<pic:nvPicPr><pic:cNvPr id="${id}" name="${attr(name)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${part.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
    );
  }

export function picture(_context: WriterContext, parser: WordWriter, image: Preview, name: string): string {
    const part = parser.registerMedia(image, image.png, "png");
    const scale = Math.min(1, 560 / image.width, 760 / image.height);
    return parser.pictureXml(part, image.width * scale, image.height * scale, name);
  }
