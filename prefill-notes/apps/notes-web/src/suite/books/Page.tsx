import { pointCfi } from "./anchors";
import { Lasso } from "./Lasso";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import "pdfjs-dist/web/pdf_viewer.css";
import { pdfjs } from "../../notes/pdfjs";
import { noteNumbers, locate, type Mark, type Point, type Segment } from "./model";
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
function getRange(node: HTMLElement, s: Segment) {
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
type Props = {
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
export function Page({
  navigate,
  crop,
  publisher,
  group,
  setGroup,
  batch,
  penOnly,
  source,
  page,
  marks,
  tool,
  color,
  weight,
  zoom,
  rotation,
  layout,
  refresh,
  edit,
  save,
  cover,
}: Props) {
  const host = useRef<HTMLDivElement>(null),
    text = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const [width, size] = useState(0),
    [visible, show] = useState(false),
    [epoch, redraw] = useState(0),
    [error, fail] = useState("");
  const [links, linkTo] = useState<{ rect: number[]; page: number }[]>([]);
  const [choices, setChoices] = useState<Mark[]>([]);
  const [draft, setDraft] = useState<Mark>(),
    origin = useRef<{ at: Point; mark: Mark }>(null);
  const [boxes, setBoxes] = useState<{ id: string; left: number; top: number; width: number; height: number }[]>([]);
  const pdf = source.pdf,
    epub = source.epub;
  useLayoutEffect(() => {
    const el = host.current!;
    const resize = new ResizeObserver(() => {
      size(el.clientWidth);
      redraw((n) => n + 1);
    });
    resize.observe(el);
    const io = new IntersectionObserver(([e]) => show(e.isIntersecting), { rootMargin: "900px" });
    io.observe(el);
    return () => {
      io.disconnect();
      resize.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    if (!epub) return;
    try {
      const body = epub.section(page, publisher);
      text.current!.replaceChildren(body);
      if (epub.fixed) {
        const w = Number(body.dataset.width),
          h = Number(body.dataset.height);
        host.current!.style.aspectRatio = w + "/" + h;
        host.current!.style.setProperty("--page-ratio", String(w / h));
        body.style.transform = "scale(" + host.current!.clientWidth / w + ")";
      }
      redraw((n) => n + 1);
    } catch (e) {
      fail((e as Error).message);
    }
  }, [epub, page, publisher]);
  useLayoutEffect(() => {
    const root = text.current?.firstElementChild as HTMLElement | null;
    if (epub?.fixed && root && width) root.style.transform = "scale(" + width / Number(root.dataset.width) + ")";
  }, [epub, width]);
  useEffect(() => {
    if (!pdf || !width || !visible) return;
    const cv = canvas.current!,
      tl = text.current!,
      el = host.current!;
    let gone = false,
      job: ReturnType<pdfjs.PDFPageProxy["render"]> | undefined,
      layer: pdfjs.TextLayer | undefined;
    void pdf
      .getPage(page + 1)
      .then(async (p) => {
        if (gone) return;
        const rot = (p.rotate + rotation) % 360;
        const scale = width / p.getViewport({ scale: 1, rotation: rot }).width;
        const viewport = p.getViewport({ scale, rotation: rot }),
          dpr = Math.min(devicePixelRatio, 2, Math.sqrt(10000000 / (width * viewport.height)));
        el.style.aspectRatio = width + "/" + viewport.height;
        el.style.setProperty("--page-ratio", String(width / viewport.height));
        cv.width = width * dpr;
        cv.height = viewport.height * dpr;
        job = p.render({ canvas: cv, viewport, transform: [dpr, 0, 0, dpr, 0, 0] });
        tl.style.setProperty("--total-scale-factor", String(scale));
        tl.style.setProperty("--scale-factor", String(scale));
        layer = new pdfjs.TextLayer({ textContentSource: p.streamTextContent(), container: tl, viewport });
        await Promise.all([job.promise, layer.render()]);
        if (gone) return;
        redraw((n) => n + 1);
        const annotations = await p.getAnnotations({ intent: "display" });
        const links = [];
        for (const a of annotations) {
          if (a.subtype !== "Link" || !a.dest) continue;
          const dest = typeof a.dest === "string" ? await pdf.getDestination(a.dest) : a.dest;
          if (!dest?.length) continue;
          const page = typeof dest[0] === "number" ? dest[0] : await pdf.getPageIndex(dest[0]);
          links.push({
            page,
            rect: [
              ...viewport.convertToViewportPoint(a.rect[0], a.rect[1]),
              ...viewport.convertToViewportPoint(a.rect[2], a.rect[3]),
            ],
          });
        }
        if (gone) return;
        linkTo(links);
        if (page === 0) {
          const thumb = document.createElement("canvas");
          thumb.width = 180;
          thumb.height = Math.min(320, (180 * cv.height) / cv.width);
          thumb.getContext("2d")!.drawImage(cv, 0, 0, 180, thumb.height);
          cover(thumb.toDataURL("image/jpeg", 0.7));
        }
      })
      .catch(() => {
        if (!gone) fail("Could not display this page.");
      });
    return () => {
      gone = true;
      job?.cancel();
      layer?.cancel();
      cv.width = 0;
      tl.replaceChildren();
    };
  }, [pdf, width, visible, page, rotation]);
  useLayoutEffect(() => {
    const node = text.current!,
      rect = host.current!.getBoundingClientRect();
    const out: typeof boxes = [];
    for (const m of marks)
      for (const seg of m.segments || []) {
        if (seg.page !== page) continue;
        const range = getRange(node, seg);
        if (!range) continue;
        for (const r of range.getClientRects())
          if (r.width && r.height)
            out.push({ id: m.id, left: r.left - rect.left, top: r.top - rect.top, width: r.width, height: r.height });
      }
    setBoxes(out);
  }, [marks, page, epoch, refresh]);
  function point(e: PointerEvent): Point {
    const r = host.current!.getBoundingClientRect();
    const x = Math.round((1000 * (e.clientX - r.left)) / r.width),
      y = Math.round((1000 * (e.clientY - r.top)) / r.height);
    return rotation === 90 ? [y, 1000 - x] : rotation === 180 ? [1000 - x, 1000 - y] : rotation === 270 ? [1000 - y, x] : [x, y];
  }
  const drawing = drawTools.includes(tool);
  const numbers = noteNumbers(marks);
  const pins: { left: number; top: number; group: Mark[] }[] = [];
  for (const m of marks) {
    if (!numbers.has(m.id) || m.page !== page) continue;
    const box = boxes.find((b) => b.id === m.id);
    if (!box) continue;
    const left = (Math.floor(box.left / width) + 1) * width - 32;
    const adjacent = pins.find((p) => Math.abs(p.top - box.top) < 32 && Math.abs(p.left - left) < 20);
    if (adjacent) adjacent.group.push(m);
    else pins.push({ left, top: box.top, group: [m] });
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (!drawing || !e.isPrimary || tool === "Lasso" || (penOnly && e.pointerType === "touch")) return;
    e.preventDefault();
    const at = point(e);
    const m = marks.find((x) => x.id === (e.target as Element).closest("g")?.dataset.id);
    if (tool === "Erase") {
      if (m) save({ ...m, deleted: true });
      return;
    }
    if (tool === "Move" && !m) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const mark =
      tool === "Move"
        ? m!
        : {
            id: crypto.randomUUID(),
            page,
            kind: tool,
            points: [at],
            width: tool === "Marker" ? weight * 6 : weight,
            color,
            updated: Date.now(),
          };
    origin.current = { at, mark };
    setDraft(mark);
  }
  function move(e: PointerEvent) {
    if (!draft || !origin.current || !e.isPrimary || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const p = point(e),
      { mark, at } = origin.current;
    const points: Point[] =
      tool === "Move"
        ? mark.points!.map(([x, y]) => [x + p[0] - at[0], y + p[1] - at[1]])
        : ["Pen", "Marker"].includes(tool)
          ? [...draft.points!, p]
          : [at, p];
    setDraft({ ...draft, points });
  }
  return (
    <div
      data-page={page}
      data-layout={layout}
      role="group"
      aria-label={source.labels[page]}
      ref={host}
      className={"bk-page " + (pdf ? "bk-pdf" : epub?.fixed ? "bk-fixed" : "bk-prose")}
      style={
        pdf || epub?.fixed
          ? { clipPath: pdf && crop ? "inset(4%)" : undefined, width: zoom * (layout === "Spread" ? 50 : 100) + "%" }
          : {}
      }
      onClick={(e) => {
        if (drawing || !getSelection()?.isCollapsed) return;
        const r = host.current!.getBoundingClientRect(),
          x = e.clientX - r.left,
          y = e.clientY - r.top;
        const hits = boxes.filter((b) => x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height);
        const choices = marks.filter((m) => hits.some((b) => b.id === m.id));
        if (choices.length) {
          e.stopPropagation();
          if (choices.length === 1) edit(choices[0]);
          else setChoices(choices);
        }
      }}
    >
      {!!choices.length && (
        <div className="bk-overlap" role="group" aria-label="Overlapping annotations">
          {choices.map((m) => (
            <button
              key={m.id}
              style={{ borderLeft: "4px solid " + m.color }}
              onClick={() => {
                setChoices([]);
                edit(m);
              }}
            >
              {m.kind} · {(m.note || m.quote)?.slice(0, 40)}
            </button>
          ))}
          <button onClick={() => setChoices([])}>Cancel</button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {links.map(({ rect: [x, y, a, b], page: n }, i) => (
        <button
          key={i}
          className="bk-internal"
          style={{
            position: "absolute",
            left: Math.min(x, a),
            top: Math.min(y, b),
            width: Math.abs(x - a),
            height: Math.abs(y - b),
            zIndex: 3,
          }}
          aria-label={"Go to page " + (n + 1)}
          onClick={(e) => {
            e.stopPropagation();
            navigate(n);
          }}
        />
      ))}
      {pdf && <canvas ref={canvas} width={0} height={0} />}
      <div data-index={page} ref={text} className={"bk-text " + (pdf ? "textLayer" : "")} />
      {boxes.map(({ id, ...style }, i) => {
        const m = marks.find((m) => m.id === id);
        if (!m) return null;
        const line = ["Underline", "Strike", "Wavy"].includes(m.kind);
        return (
          <span
            data-id={id}
            key={i}
            className="bk-box"
            data-ink-kind={m.kind}
            style={{
              ...style,
              background: line ? "transparent" : m.color + "80",
              borderBottom: line && m.kind !== "Wavy" ? "2px solid " + m.color : "",
              ...(m.kind === "Wavy"
                ? {
                    backgroundImage:
                      'url("data:image/svg+xml,' +
                      encodeURIComponent(
                        '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="5"><path d="M0 2.5q2 -3 4 0t4 0" fill="none" stroke="' +
                          m.color +
                          '" stroke-width="1.5"/></svg>',
                      ) +
                      '")',
                    backgroundRepeat: "repeat-x",
                    backgroundPosition: "bottom left",
                  }
                : {}),
              height: m.kind === "Strike" ? style.height / 2 : style.height,
            }}
          />
        );
      })}
      {pins.map(({ top, left, group }) => (
        <button
          key={group[0].id}
          className="bk-pin"
          aria-label={group.length > 1 ? group.length + " overlapping notes" : "Note " + group[0].note}
          style={{ top, left: crop && pdf ? left - width * 0.04 : left }}
          onClick={(e) => {
            e.stopPropagation();
            if (group.length === 1) edit(group[0]);
            else setChoices(group);
          }}
        >
          {group.length > 1 ? group.length + "×" : numbers.get(group[0].id)}
        </button>
      ))}
      <svg
        className="bk-ink"
        onClick={(e) => e.stopPropagation()}
        style={{ pointerEvents: drawing ? "auto" : "none", touchAction: penOnly ? "pan-x pan-y pinch-zoom" : "none" }}
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        onPointerDown={down}
        onPointerMove={move}
        onPointerCancel={() => setDraft(undefined)}
        onPointerUp={(e) => {
          if (draft && e.currentTarget.hasPointerCapture(e.pointerId)) {
            save(draft);
            if (["Pin", "Text box"].includes(tool)) edit(draft);
            setDraft(undefined);
          }
        }}
      >
        <g transform={"rotate(" + rotation + " 500 500)"}>
          {marks
            .filter((m) => m.page === page && m.points && m.id !== draft?.id)
            .map((m) => (
              <Shape key={m.id} m={m} />
            ))}
          {draft && <Shape m={draft} />}
          {tool === "Lasso" && (
            <Lasso
              marks={marks.filter((m) => m.page === page && m.points)}
              selected={marks.filter((m) => m.page === page && group.includes(m.id))}
              select={setGroup}
              commit={batch}
              point={point}
              penOnly={penOnly}
            />
          )}
        </g>
      </svg>
    </div>
  );
}
