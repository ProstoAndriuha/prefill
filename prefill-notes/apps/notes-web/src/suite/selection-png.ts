import type { Area, CellStyle, Model } from "@ironcalc/wasm-xlsx";

// Bound work even for hidden rows, then check the backing store before allocating it.
export function imageLayout(book: Pick<Model, "getColumnWidth" | "getRowHeight">, area: Area) {
  const tooLarge = "Selection too large for a PNG. Select a smaller range.";
  if (area.width * area.height > 20000) throw new RangeError(tooLarge);
  function offsets(count: number, size: (index: number) => number) {
    const edges = [0];
    for (let i = 0; i < count; i++) {
      const end = edges[i] + Math.round(size(i));
      if (end > 8192) throw new RangeError(tooLarge);
      edges.push(end);
    }
    return edges;
  }
  const x = offsets(area.width, (i) => book.getColumnWidth(area.sheet, area.column + i));
  const y = offsets(area.height, (i) => book.getRowHeight(area.sheet, area.row + i));
  const width = x[area.width], height = y[area.height];
  if (width * height > 16000000) throw new RangeError(tooLarge);
  if (!width || !height) throw new RangeError("The selected rows or columns are hidden.");
  return { x, y, width, height };
}

type ImageTheme = { paper: string; ink: string; grid: string; family: string };

/** Pick dark or light ink automatically for a hex background color using WCAG relative luminance. */
export function contrastTextColor(hexColor: string): string {
  const raw = hexColor.trim().replace(/^#/, "");
  const full = raw.length === 3 ? raw.split("").map((ch) => ch + ch).join("") : raw;
  if (!/^[0-9a-f]{6}$/i.test(full)) return "#202124";
  const channel = (offset: number) => {
    const c = Number.parseInt(full.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance < 0.36 ? "#ffffff" : "#202124";
}

function drawText(ctx: CanvasRenderingContext2D, text: string, type: number, style: CellStyle, w: number, h: number) {
  const { font, alignment } = style;
  const size = font.sz || 13;
  const horizontal = alignment?.horizontal;
  const align = !horizontal || horizontal === "general" ? (type === 1 ? "right" : type === 4 ? "center" : "left") : horizontal;
  ctx.textAlign = align === "center" || align === "right" ? align : "left";
  ctx.textBaseline = "middle";
  const x = ctx.textAlign === "right" ? w - 4 : ctx.textAlign === "center" ? w / 2 : 4;
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    if (!alignment?.wrap_text) {
      lines.push(line);
      continue;
    }
    let part = "";
    for (const word of line.split(/(\s+)/)) {
      if (part && ctx.measureText(part + word).width > w - 8) {
        lines.push(part.trimEnd());
        part = "";
      }
      part += word;
    }
    lines.push(part);
  }
  const step = size * 1.5;
  const block = lines.length * step;
  const y = alignment?.vertical === "top" ? 0 : alignment?.vertical === "center" ? (h - block) / 2 : h - block;
  lines.forEach((line, i) => {
    const middle = y + (i + 0.5) * step;
    ctx.fillText(line, x, middle);
    if (font.u || font.strike) {
      const width = ctx.measureText(line).width;
      const left = ctx.textAlign === "right" ? x - width : ctx.textAlign === "center" ? x - width / 2 : x;
      if (font.u) ctx.fillRect(left, middle + size / 2, width, 1);
      if (font.strike) ctx.fillRect(left, middle, width, 1);
    }
  });
}

// Read the model directly. The editor canvas contains only the viewport and its overlays.
export function selectionPng(book: Model, area: Area, theme: ImageTheme): Promise<Blob> {
  const { x, y, width, height } = imageLayout(book, area);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = theme.paper;
  ctx.fillRect(0, 0, width, height);
  const grid = book.getShowGridLines(area.sheet);
  const borders: (() => void)[] = [];
  const merged = new Map<number, { right: number; bottom: number } | null>();
  for (const cell of book.getMergedCells(area.sheet)) {
    const left = cell.column - area.column, top = cell.row - area.row;
    const right = Math.min(area.width, left + cell.width), bottom = Math.min(area.height, top + cell.height);
    for (let r = Math.max(0, top); r < bottom; r++)
      for (let c = Math.max(0, left); c < right; c++)
        merged.set(r * area.width + c, r === top && c === left ? { right, bottom } : null);
  }

  for (let r = 0; r < area.height; r++) {
    for (let c = 0; c < area.width; c++) {
      const span = merged.get(r * area.width + c);
      if (span === null) continue;
      const w = x[span?.right ?? c + 1] - x[c], h = y[span?.bottom ?? r + 1] - y[r];
      if (w <= 0 || h <= 0) continue;
      const cell = [area.sheet, area.row + r, area.column + c] as const;
      const { style, icon, data_bar, rating } = book.getCellStyle(...cell);
      const { fill, font, border } = style;
      ctx.save();
      ctx.translate(x[c], y[r]);
      const fillHex = book.resolveColor(fill.color);
      ctx.fillStyle = fillHex || theme.paper;
      ctx.fillRect(0, 0, w, h);
      if (grid && !fill.color) {
        ctx.strokeStyle = theme.grid;
        ctx.strokeRect(0.5, 0.5, w, h);
      }
      const text = book.getFormattedCellValue(...cell);
      if (text && ![icon, data_bar, rating].some((mark) => mark && !mark.show_value)) {
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.clip();
        ctx.fillStyle = book.resolveColor(font.color) || (fillHex ? contrastTextColor(fillHex) : theme.ink);
        ctx.font = `${font.i ? "italic " : ""}${font.b ? "bold " : ""}${font.sz || 13}px ${theme.family}`;
        drawText(ctx, text, book.getCellType(...cell), style, w, h);
      }
      ctx.restore();

      // Draw explicit edges last so a neighbouring fill cannot cover them.
      for (const side of ["top", "bottom", "left", "right"] as const) {
        const edge = border[side];
        if (!edge) continue;
        borders.push(() => {
          const horizontal = side === "top" || side === "bottom";
          const kind = edge.style;
          const thickness = kind === "thick" ? 3 : kind.startsWith("medium") ? 2 : 1;
          // Adjacent cells can both report the same edge. Centre it on their shared boundary.
          const inset = kind === "double" ? 1.5 : thickness / 2;
          const line = (at: number, limit: number) => Math.max(inset, Math.min(limit - inset, at + (thickness % 2) / 2));
          const a = horizontal ? x[c] : line(x[c] + (side === "right" ? w : 0), width);
          const b = horizontal ? line(y[r] + (side === "bottom" ? h : 0), height) : y[r];
          ctx.strokeStyle = book.resolveColor(edge.color) || theme.ink;
          ctx.lineWidth = thickness;
          ctx.setLineDash(kind === "dotted" ? [1, 2] : kind.endsWith("dotdot") ? [5, 3, 1, 3, 1, 3]
            : kind.endsWith("dot") ? [5, 3, 1, 3] : kind.includes("dash") ? [5, 3] : []);
          ctx.beginPath();
          for (const d of kind === "double" ? [-1, 1] : [0]) {
            ctx.moveTo(horizontal ? a : a + d, horizontal ? b + d : b);
            ctx.lineTo(horizontal ? a + w : a + d, horizontal ? b + d : b + h);
          }
          ctx.stroke();
        });
      }
    }
  }
  borders.forEach((draw) => draw());
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("PNG encoding failed")), "image/png"));
}
