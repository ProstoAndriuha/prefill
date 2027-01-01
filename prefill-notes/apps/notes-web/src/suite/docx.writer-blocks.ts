import { type Node, esc, decodeDataUri, imageDimensions } from "./docx.format.ts";
import type { WriterContext, WordWriter } from "./docx.writer-context.ts";

export function blocks(context: WriterContext, parser: WordWriter,
    nodes: Node[] = [],
    ctx: { quote?: number; listLevel?: number; tabPosTwips?: number } = {},
  ): string {
    let out = "";
    for (const node of nodes) {
      const children = (node.content ?? []) as Node[];
      switch (node.type) {
        case "attachment":
        case "sheetEmbed": {
          const embed = context.embeds.get(node.attrs?.id);
          if (!embed || embed.type !== node.type) {
            out += parser.paragraph([{ type: "text", text: node.type === "attachment" ? "Attachment unavailable" : "Spreadsheet unavailable" }]);
          } else if (embed.type === "attachment") {
            const text = `Attachment: ${embed.name} (${embed.image ? "image preview" : "file not included"})`;
            out += parser.paragraph([{ type: "text", text }]);
            if (embed.image) out += parser.picture(embed.image, embed.name);
          } else {
            const text = `Spreadsheet: ${embed.name} (${embed.rows?.length ? "static excerpt" : "preview unavailable"})`;
            out += parser.paragraph([{ type: "text", text }]);
            if (embed.rows?.length) {
              const content = embed.rows.map((row) => ({
                type: "tableRow",
                content: row.map((text) => ({
                  type: "tableCell",
                  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
                })),
              }));
              out += parser.blocks([{ type: "table", content }], ctx);
            }
          }
          break;
        }
        case "docImage": {
          const src = typeof node.attrs?.src === "string" ? node.attrs.src : "";
          const decoded = src ? decodeDataUri(src) : null;
          if (!decoded) break;
          const part = parser.registerMedia(src, decoded.data, decoded.ext);
          const dims = imageDimensions(decoded.data, decoded.ext);
          const rawWidth = typeof node.attrs?.width === "number" && node.attrs.width > 0 ? node.attrs.width : dims?.width ?? 480;
          const widthPx = Math.max(24, Math.min(720, rawWidth));
          const heightPx = dims ? Math.max(24, Math.round(widthPx * (dims.height / dims.width))) : Math.round(widthPx * 0.6);
          const alt = typeof node.attrs?.alt === "string" && node.attrs.alt ? node.attrs.alt : "Image";
          const align = typeof node.attrs?.align === "string" ? node.attrs.align : undefined;
          out += parser.pictureXml(part, widthPx, heightPx, alt, align);
          break;
        }
        case "pageBreak":
          out += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
          break;
        case "paragraph":
          out += parser.paragraph(children, {
            style: ctx.quote ? "Quote" : undefined,
            align: typeof node.attrs?.textAlign === "string" ? node.attrs.textAlign : undefined,
            attrs: node.attrs,
            tabPosTwips: ctx.tabPosTwips,
          });
          break;
        case "heading": {
          const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
          out += parser.paragraph(children, {
            style: `Heading${level}`,
            align: typeof node.attrs?.textAlign === "string" ? node.attrs.textAlign : undefined,
            attrs: node.attrs,
            tabPosTwips: ctx.tabPosTwips,
          });
          break;
        }
        case "bulletList":
        case "orderedList":
        case "taskList": {
          const numId = node.type === "orderedList" ? 2 : 1;
          const level = ctx.listLevel ?? 0;
          const listItems = children.filter((c) => c.type === "listItem" || c.type === "taskItem");
          for (const item of listItems) {
            const prefix = item.type === "taskItem" ? (item.attrs?.checked ? "☑ " : "☐ ") : undefined;
            const itemChildren = (item.content ?? []) as Node[];
            let first = true;
            for (const child of itemChildren) {
              if (child.type === "paragraph") {
                out += parser.paragraph((child.content ?? []) as Node[], {
                  numId,
                  level,
                  align: typeof child.attrs?.textAlign === "string" ? child.attrs.textAlign : undefined,
                  attrs: child.attrs,
                  tabPosTwips: ctx.tabPosTwips,
                  prefix: first ? prefix : undefined,
                });
                first = false;
              } else if (child.type === "attachment" || child.type === "sheetEmbed" || child.type === "docImage" || child.type === "pageBreak") {
                out += parser.blocks([child], ctx);
              } else if (child.type === "bulletList" || child.type === "orderedList" || child.type === "taskList") {
                out += parser.blocks([child], { ...ctx, listLevel: level + 1 });
              }
            }
          }
          break;
        }
        case "blockquote":
          out += parser.blocks(children, { ...ctx, quote: (ctx.quote ?? 0) + 1 });
          break;
        case "codeBlock": {
          const code = parser.plainText(node);
          const runs = code
            .split("\n")
            .map((line, i) => (i ? "<w:br/>" : "") + `<w:t xml:space="preserve">${esc(line)}</w:t>`)
            .join("");
          out += `<w:p><w:pPr><w:pStyle w:val="CodeBlock"/></w:pPr><w:r>${runs}</w:r></w:p>`;
          break;
        }
        case "horizontalRule":
          out += parser.paragraph([], { border: true });
          break;
        case "table":
          out += parser.renderTable(node, ctx);
          break;
        default:
          if (children.length) out += parser.blocks(children, ctx);
      }
    }
    return out;
  }
