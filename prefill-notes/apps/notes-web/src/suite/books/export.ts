import { PDFDocument, rgb } from "pdf-lib";
import { pdfjs } from "../../notes/pdfjs";
import { type Item } from "../storage";
import type { Library } from "./library";
import { type Mark, locate } from "./model";
export async function exportPdf(lib: Library, item: Item, marks: Mark[]) {
  const raw = await lib.read(item);
  const doc = await PDFDocument.load(raw);
  const task = pdfjs.getDocument({ data: raw.slice() });
  const source = await task.promise;
  try {
    for (const [n, page] of doc.getPages().entries()) {
      if (!marks.some((m) => m.page === n || m.segments?.some((s) => s.page === n))) continue;
      const p = await source.getPage(n + 1);
      const viewport = p.getViewport({ scale: 1 });
      const chunks = (await p.getTextContent()).items.filter((x) => "str" in x);
      const text = chunks.map((x) => x.str).join("");
      for (const m of marks) {
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(m.color.slice(i, i + 2), 16) / 255);
        const color = rgb(r, g, b);
        for (const s of m.kind === "Note" ? [] : m.segments || []) {
          if (s.page !== n) continue;
          const start = locate(text, s);
          if (start < 0) continue;
          let offset = 0;
          for (const c of chunks) {
            const a = Math.max(0, start - offset),
              z = Math.min(c.str.length, start + s.quote.length - offset);
            offset += c.str.length;
            if (z <= a) continue;
            const x = c.transform[4] + (c.width * a) / c.str.length,
              y = c.transform[5];
            if (m.kind === "Wavy") {
              const length = (c.width * (z - a)) / c.str.length;
              page.drawSvgPath("M0 0 " + "q1.5 -2 3 0t3 0 ".repeat(Math.ceil(length / 6)), {
                x,
                y: y - 1,
                borderWidth: 1,
                borderColor: color,
              });
              continue;
            }
            page.drawRectangle({
              x,
              y: y + (m.kind === "Strike" ? c.height * 0.35 : -1),
              width: (c.width * (z - a)) / c.str.length,
              height: m.kind === "Highlight" ? c.height : 1.5,
              color,
              opacity: m.kind === "Highlight" ? 0.4 : 1,
            });
          }
        }
        if (m.page !== n || !m.points?.length) continue;
        const pts = m.points.map(([x, y]) => {
          const [px, py] = viewport.convertToPdfPoint((x * viewport.width) / 1000, (y * viewport.height) / 1000);
          return { x: px, y: py };
        });
        const a = pts[0],
          z = pts.at(-1)!,
          w = Math.abs(a.x - z.x),
          h = Math.abs(a.y - z.y),
          borderWidth = ((m.width || 3) * viewport.width) / 1000;
        if (m.kind === "Ellipse")
          page.drawEllipse({
            x: (a.x + z.x) / 2,
            y: (a.y + z.y) / 2,
            xScale: w / 2,
            yScale: h / 2,
            borderColor: color,
            borderWidth,
          });
        else if (["Rectangle", "Region"].includes(m.kind))
          page.drawRectangle({
            x: Math.min(a.x, z.x),
            y: Math.min(a.y, z.y),
            width: w,
            height: h,
            borderColor: color,
            borderWidth,
            color: m.kind === "Region" ? color : undefined,
            opacity: 0.35,
          });
        else if (pts.length === 1) page.drawCircle({ ...a, size: 5, color });
        else
          for (let i = 1; i < pts.length; i++)
            page.drawLine({
              start: pts[i - 1],
              end: pts[i],
              color,
              thickness: borderWidth,
              opacity: m.kind === "Marker" ? 0.35 : 1,
            });
        if (m.kind === "Arrow") {
          const angle = Math.atan2(z.y - a.y, z.x - a.x);
          for (const t of [-0.55, 0.55])
            page.drawLine({
              start: z,
              end: { x: z.x - 12 * Math.cos(angle + t), y: z.y - 12 * Math.sin(angle + t) },
              color,
              thickness: borderWidth,
            });
        }
        if (m.kind === "Text box" && m.note) {
          const cv = document.createElement("canvas");
          cv.width = 1400;
          cv.height = 64;
          const ctx = cv.getContext("2d")!;
          ctx.fillStyle = m.color;
          ctx.font = "40px system-ui";
          ctx.fillText(m.note, 0, 44, 1380);
          const img = await doc.embedPng(cv.toDataURL());
          page.drawImage(img, { x: a.x + 7, y: a.y - 6, width: 420, height: 19.2 });
        }
      }
    }
    // Render the appendix with browser fonts so multilingual comments survive export.
    const notes = marks.filter((m) => m.note || m.sketch?.length);
    if (notes.length) {
      const cv = document.createElement("canvas");
      cv.width = 1200;
      cv.height = 1600;
      const ctx = cv.getContext("2d")!;
      let y = 0;
      function reset() {
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 1200, 1600);
        ctx.fillStyle = "#171717";
        ctx.font = "28px system-ui";
        y = 80;
      }
      async function finish() {
        const img = await doc.embedPng(cv.toDataURL());
        doc.addPage([600, 800]).drawImage(img, { x: 0, y: 0, width: 600, height: 800 });
      }
      reset();
      for (const m of notes) {
        let line = "";
        for (const c of "Page " + (m.page + 1) + " · " + m.kind + "\n" + (m.note || "") + "\n\n") {
          if (c === "\n" || ctx.measureText(line + c).width > 1040) {
            ctx.fillText(line, 80, y);
            y += 42;
            line = "";
            if (y > 1530) {
              await finish();
              reset();
            }
          }
          if (c !== "\n") line += c;
        }
        if (m.sketch?.length) {
          if (y > 1210) {
            await finish();
            reset();
          }
          for (const stroke of m.sketch) {
            ctx.beginPath();
            ctx.lineWidth = 3;
            ctx.strokeStyle = stroke.color;
            for (const [x, z] of stroke.line) ctx.lineTo(80 + x, y + z);
            ctx.stroke();
          }
          y += 295;
        }
      }
      if (y > 80) await finish();
    }
    return new Blob([(await doc.save()).slice()], { type: "application/pdf" });
  } finally {
    await task.destroy();
  }
}
