
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";

import "pdfjs-dist/web/pdf_viewer.css";
import { pdfjs } from "../../notes/pdfjs";
import { noteNumbers, type Mark, type Point } from "./model";

import { drawTools, getRange, type Props } from "./page-tools";

export function usePageController({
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
  return {
    batch,
    boxes,
    canvas,
    choices,
    crop,
    down,
    draft,
    drawing,
    edit,
    epub,
    error,
    group,
    host,
    layout,
    links,
    marks,
    move,
    navigate,
    numbers,
    page,
    pdf,
    penOnly,
    pins,
    point,
    rotation,
    save,
    setChoices,
    setDraft,
    setGroup,
    source,
    text,
    tool,
    width,
    zoom,
  };
}
