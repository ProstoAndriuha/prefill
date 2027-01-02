import { pointCfi } from "./anchors";

import type { PDFDocumentProxy } from "pdfjs-dist";

import { locate, type Mark, type Segment } from "./model";
import type { Epub } from "./epub";

export type Source = { pdf?: PDFDocumentProxy; epub?: Epub; labels: string[] };

export const drawTools = [
  "Pen",
  "Marker",
  "Region",
  "Rectangle",
  "Ellipse",
  "Arrow",
  "Line",
  "Pin",
  "Text box",
  "Move",
  "Lasso",
  "Erase",
];

export function selection() {
  const sel = getSelection();
  if (!sel?.rangeCount || sel.isCollapsed) return [];
  const r = sel.getRangeAt(0),
    parts: Segment[] = [];
  for (const node of document.querySelectorAll<HTMLElement>(".bk-text")) {
    if (!r.intersectsNode(node)) continue;
    const part = document.createRange();
    part.selectNodeContents(node);
    let start = 0;
    if (node.contains(r.startContainer)) {
      part.setEnd(r.startContainer, r.startOffset);
      start = part.toString().length;
      part.selectNodeContents(node);
      part.setStart(r.startContainer, r.startOffset);
    }
    if (node.contains(r.endContainer)) part.setEnd(r.endContainer, r.endOffset);
    const quote = part.toString();
    if (quote.trim()) {
      const end = start + quote.length,
        text = node.textContent || "";
      parts.push({
        page: Number(node.dataset.index),
        start,
        end,
        quote,
        before: text.slice(Math.max(0, start - 30), start),
        after: text.slice(end, end + 30),
        cfi: pointCfi(node, start),
        endCfi: pointCfi(node, end),
      });
    }
  }
  return parts;
}

export function getRange(node: HTMLElement, s: Segment) {
  const start = locate(node.textContent || "", s);
  if (start < 0) return;
  const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let n: Node | null,
    offset = 0;
  const r = new Range();
  while ((n = walk.nextNode())) {
    const next = offset + (n.textContent?.length || 0);
    if (offset <= start && next > start) r.setStart(n, start - offset);
    if (next >= start + s.quote.length) {
      r.setEnd(n, start + s.quote.length - offset);
      return r;
    }
    offset = next;
  }
}

export function Shape({ m }: { m: Mark }) {
  const pts = m.points || [];
  if (!pts.length) return null;
  const [x, y] = pts[0],
    [a, b] = pts.at(-1)!,
    w = Math.abs(x - a),
    h = Math.abs(y - b);
  const angle = Math.atan2(b - y, a - x);
  return (
    <g
      data-id={m.id}
      stroke={m.color}
      fill="none"
      strokeWidth={m.width || 3}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={["Marker", "Region"].includes(m.kind) ? 0.4 : 1}
    >
      {m.kind === "Ellipse" ? (
        <ellipse cx={(x + a) / 2} cy={(y + b) / 2} rx={w / 2} ry={h / 2} />
      ) : m.kind === "Rectangle" || m.kind === "Region" ? (
        <rect x={Math.min(x, a)} y={Math.min(y, b)} width={w} height={h} fill={m.kind === "Region" ? m.color : "none"} />
      ) : m.kind === "Pin" || m.kind === "Text box" ? (
        <>
          <circle cx={x} cy={y} r="10" fill={m.color} />
          {m.kind === "Text box" && (
            <text x={x + 14} y={y} fontSize="22" stroke="none" fill={m.color}>
              {m.note}
            </text>
          )}
        </>
      ) : (
        <>
          <polyline points={pts.map((p) => p.join(",")).join(" ")} />
          {m.kind === "Arrow" &&
            [-0.55, 0.55].map((t) => (
              <line key={t} x1={a} y1={b} x2={a - 20 * Math.cos(angle + t)} y2={b - 20 * Math.sin(angle + t)} />
            ))}
        </>
      )}
    </g>
  );
}

export type Props = {
  source: Source;
  page: number;
  marks: Mark[];
  tool: string;
  color: string;
  weight: number;
  navigate: (n: number) => void;
  crop: boolean;
  publisher: boolean;
  zoom: number;
  rotation: number;
  layout: string;
  refresh: string;
  edit: (m: Mark) => void;
  save: (m: Mark) => void;
  group: string[];
  setGroup: (ids: string[]) => void;
  batch: (changes: Mark[]) => void;
  penOnly: boolean;
  cover: (s: string) => void;
};
