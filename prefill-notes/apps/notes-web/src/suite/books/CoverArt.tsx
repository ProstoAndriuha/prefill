import { useMemo, useState } from "react";

type Palette = [string, string, string, string, string, string];
// Paper, ink, sky, distant shapes, foreground, and a small highlight.
const palettes: Palette[] = [
  ["#e9bd85", "#253434", "#e3b884", "#9c7158", "#455c55", "#f4df9c"],
  ["#a7c7c5", "#203947", "#9ec6c7", "#658d97", "#365d67", "#f3d798"],
  ["#d3a3a0", "#382c46", "#d19b9f", "#9a718b", "#624963", "#f8d8a0"],
  ["#c3caa4", "#283e38", "#b4c6a1", "#738e75", "#456654", "#e9d892"],
  ["#b1b2d1", "#292d4b", "#858db8", "#606b98", "#3c456d", "#f2dcb6"],
  ["#dfb68e", "#493132", "#dba282", "#ac715f", "#714e50", "#f3dc9e"],
  ["#b6c4d2", "#26344b", "#a2b8ca", "#738da9", "#435a75", "#f0d69a"],
  ["#cbb5a2", "#393542", "#b4a1a7", "#84718a", "#524b65", "#e7c693"],
  ["#d9c78d", "#40392a", "#d8bd79", "#a68b52", "#71643e", "#f7e5a6"],
  ["#b4c6aa", "#294039", "#91af9a", "#688b80", "#426559", "#ebcd9a"],
];

function hash(text: string) {
  let h = 2166136261;
  for (const c of text) {
    h ^= c.codePointAt(0)!;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function xml(text: string) {
  return text
    .replace(/[\uD800-\uDFFF]/gu, "�")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}
function wrap(text: string, width: number, limit: number) {
  const chars = Array.from(text.trim().replace(/\s+/g, " "));
  const lines: string[] = [];
  while (chars.length && lines.length < limit) {
    let end = Math.min(width, chars.length);
    if (end < chars.length) {
      const space = chars.slice(0, end + 1).lastIndexOf(" ");
      if (space > width / 2) end = space;
    }
    lines.push(chars.splice(0, end).join("").trim());
    while (chars[0] === " ") chars.shift();
  }
  if (chars.length && lines.length)
    lines[lines.length - 1] =
      Array.from(lines.at(-1)!)
        .slice(0, width - 1)
        .join("") + "…";
  return lines;
}

// The artwork is drawn on a small integer grid, then enlarged as an image.
// Its title and author are escaped before insertion into the SVG.
export function illustratedCover(title: string, author = "", category = "") {
  let seed = hash(title + "|" + author);
  const initial = seed;
  const random = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * max);
  };
  const [paper, ink, sky, far, near, light] = palettes[initial % palettes.length];
  const parts: string[] = [];
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`);
  };
  const disk = (x: number, y: number, r: number, color: string) => {
    for (let dy = -r; dy <= r; dy += 2) {
      const dx = Math.floor(Math.sqrt(r * r - dy * dy) / 2) * 2;
      if (dx) rect(x - dx, y + dy, dx * 2, 2, color);
    }
  };
  const line = (x: number, y: number, x2: number, y2: number, color: string, size = 2) => {
    const steps = Math.max(Math.abs(x2 - x), Math.abs(y2 - y), 1);
    for (let i = 0; i <= steps; i += 2)
      rect(Math.round((x + ((x2 - x) * i) / steps) / 2) * 2, Math.round((y + ((y2 - y) * i) / steps) / 2) * 2, size, size, color);
  };
  // Boundaries and typographic area.
  rect(0, 0, 144, 208, ink);
  rect(2, 2, 140, 204, paper);
  rect(6, 6, 132, 2, ink);
  rect(12, 12, 8, 2, ink);
  rect(12, 16, 4, 2, ink);
  rect(124, 12, 8, 2, ink);
  rect(128, 16, 4, 2, ink);
  rect(6, 200, 132, 2, ink);
  rect(8, 72, 128, 114, ink);
  rect(10, 74, 124, 110, sky);
  const words = (title + " " + category).toLowerCase();
  const motif = /forest|nature|garden|tree|botan/.test(words)
    ? 0
    : /sea|ocean|island|water|ship|tide/.test(words)
      ? 1
      : /space|star|moon|science|time/.test(words)
        ? 2
        : /city|street|london|town/.test(words)
          ? 3
          : /castle|gothic|house|ghost|mystery/.test(words)
            ? 4
            : initial % 6;
  // Sun or moon and scattered sky marks.
  disk(35 + random(68), 94 + random(14), 10 + random(7), light);
  for (let i = 0; i < 12; i++) {
    const x = 14 + random(57) * 2,
      y = 78 + random(13) * 2;
    rect(x, y, 2 + random(2) * 2, 2, light);
  }
  if (motif === 0) {
    rect(10, 137, 124, 47, far);
    for (let x = 10; x < 130; x += 12) {
      const top = 107 + random(22);
      rect(x + 4, top + 8, 2, 40, ink);
      for (let y = top; y < top + 30; y += 6) {
        const w = Math.floor((y - top) / 2) + 4;
        rect(Math.max(10, x + 5 - w), y, Math.min(w * 2, 134 - Math.max(10, x + 5 - w)), 4, near);
      }
    }
    for (let i = 0; i < 22; i++) rect(12 + random(60) * 2, 150 + random(15) * 2, 2, 2, light);
  } else if (motif === 1) {
    rect(10, 125, 124, 59, far);
    for (let y = 130; y < 183; y += 6) {
      for (let x = 10 + random(8); x < 126; x += 14 + random(8))
        rect(x, y, Math.min(6 + random(6), 134 - x), 2, y % 3 ? near : light);
    }
    // A small sailing boat.
    rect(53, 143, 34, 4, ink);
    rect(59, 147, 23, 3, ink);
    rect(69, 110, 2, 33, ink);
    for (let i = 0; i < 12; i++) rect(71, 113 + i * 2, 2 + i * 2, 2, light);
  } else if (motif === 2) {
    rect(10, 143, 124, 41, near);
    for (let i = 0; i < 28; i++) {
      const x = 12 + random(60) * 2,
        y = 103 + random(38) * 2;
      rect(x, y, 2, 2, light);
      if (i % 6 === 0) {
        rect(x - 2, y, 6, 2, light);
        rect(x, y - 2, 2, 6, light);
      }
    }
    line(10, 165, 49, 147, far, 4);
    line(49, 147, 93, 156, far, 4);
    line(93, 156, 133, 138, far, 4);
  } else if (motif === 3 || motif === 4) {
    rect(10, 154, 124, 30, near);
    for (let x = 10; x < 130;) {
      const w = Math.min(12 + random(6) * 2, 134 - x),
        h = 20 + random(29) * 2,
        y = 154 - h;
      rect(x, y, w, h, motif === 4 ? ink : near);
      rect(x + 2, y - 3, Math.max(4, w - 4), 4, ink);
      if (motif === 4) for (let j = x + 2; j < x + w - 2; j += 6) rect(j, y - 6, 3, 5, ink);
      for (let yy = y + 6; yy < 150; yy += 7)
        for (let xx = x + 3; xx < x + w - 3; xx += 6) if (random(4)) rect(xx, yy, 2, 3, light);
      x += w + 2;
    }
    rect(10, 165, 124, 3, ink);
  } else {
    // Mountain ridges in steps, with a trail descending through the valley.
    for (let x = 10; x < 134; x += 2) {
      const y = 128 + Math.round(12 * Math.sin((x + (initial % 31)) / 15) + 8 * Math.sin(x / 9));
      rect(x, y, 2, 184 - y, far);
    }
    for (let x = 10; x < 134; x += 2) {
      const y = 151 + Math.round(10 * Math.sin((x + (initial % 23)) / 17));
      rect(x, y, 2, 184 - y, near);
    }
    for (let i = 0; i < 9; i++) rect(67 - i * 2 + (i % 2) * 4, 161 + i * 2, 3 + i * 2, 2, light);
  }
  // An inset rule gives every illustration a finished print border.
  rect(10, 181, 124, 3, ink);
  const titleLines = wrap(title || "Untitled book", 17, 4);
  const font = titleLines.length > 3 ? 11 : titleLines.length > 2 ? 12 : 15;
  const lineHeight = font + 1;
  const titleY = Math.round(42 + font * 0.35 - ((titleLines.length - 1) * lineHeight) / 2);
  const titleText = titleLines
    .map((v, i) => {
      const width = Array.from(v).reduce(
        (sum, c) => sum + (c.codePointAt(0)! > 0x2fff ? 1 : /[MW@]/.test(c) ? 0.92 : /[il.,' ]/.test(c) ? 0.32 : 0.62) * font,
        0,
      );
      const fit = width > 126 ? ' textLength="126" lengthAdjust="spacingAndGlyphs"' : "";
      return `<text x="72" y="${titleY + i * lineHeight}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="${font}" font-weight="750" fill="${ink}"${fit}>${xml(v)}</text>`;
    })
    .join("");
  const authorText = wrap(author || "Personal library", 25, 1)
    .map(
      (v) =>
        `<text x="72" y="196" text-anchor="middle" font-family="system-ui,monospace" font-size="8" font-weight="650" fill="${ink}">${xml(v)}</text>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="288" height="416" viewBox="0 0 144 208"><g shape-rendering="crispEdges">${parts.join("")}</g>${titleText}${authorText}</svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

export function BookCoverImage({
  title,
  author = "",
  category = "",
  src = "",
}: {
  title: string;
  author?: string;
  category?: string;
  src?: string;
}) {
  const [failedSrc, fail] = useState("");
  const actual = !!src && failedSrc !== src;
  const fallback = useMemo(() => illustratedCover(title, author, category), [title, author, category]);
  return (
    <img
      src={actual ? src : fallback}
      alt=""
      loading="lazy"
      decoding="async"
      data-cover-art={actual ? "edition" : "illustrated"}
      style={actual ? { backgroundImage: `url("${fallback}")`, backgroundSize: "cover" } : undefined}
      onError={() => {
        if (actual) fail(src);
      }}
    />
  );
}
