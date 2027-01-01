import * as D from "../notes/draw";
import type { El, Pt } from "../notes/draw";
import { download, fileName } from "../notes/text";

import { fileKind } from "../notes/files";

import { measure, readImage, toPng, newId } from "./canvas-tools";
import type { CanvasProps } from "./useCanvasState";
import type { useCanvasState } from "./useCanvasState";
import type { useCanvasHistory } from "./useCanvasHistory";

export function useCanvasFiles(previous: CanvasProps
  & ReturnType<typeof useCanvasState>
  & ReturnType<typeof useCanvasHistory>) {
  const {
    page,
    images,
    saveImage,
    exportDrawing,
    saveFile,
    root,
    doc,
    view,
    setView,
    setTool,
    keepTool,
    setSel,
    setDraft,
    setErasing,
    setNotice,
    defaults,
    drag,
    fingers,
    pinch,
    docRef,
    snap,
    commit,
  } = previous;
  async function addImages(list: FileList | File[], at?: Pt) {
    const made: El[] = [];
    let unsaved = 0;
    let n = 0;
    for (const f of Array.from(list)) {
      const img = await readImage(f);
      if (!img) continue;
      const k = Math.min(1, 360 / Math.max(img.w, img.h));
      const c = at ?? centre();
      const blob = await saveImage(img.url);
      if (!blob) {
        unsaved++;
        continue;
      }
      const el: El = { t: "image", id: newId(), blob, x: snap(c.x - (img.w * k) / 2 + n * 16), y: snap(c.y - (img.h * k) / 2 + n * 16), w: Math.round(img.w * k), h: Math.round(img.h * k) };
      made.push(el);
      n++;
    }
    if (made.length) {
      // Added to the drawing as it is now: it may have changed while the pictures uploaded.
      commit(made.reduce(D.add, docRef.current), docRef.current);
      setSel(made.map((e) => e.id));
      setTool("select");
    }
    if (unsaved) setNotice(`${unsaved === 1 ? "That picture" : "Those pictures"} couldn't be saved. Check your connection and storage.`);
    else if (!made.length && list.length) setNotice("Only PNG, JPEG, WebP and GIF images can be added.");
  }

  /** Anything dropped or picked: pictures become pictures, other files become cards that open them. */
  async function addAny(list: FileList | File[], at?: Pt) {
    const all = Array.from(list);
    const pics = all.filter((f) => /^image\/(png|jpeg|webp|gif)$/.test(f.type));
    const rest = all.filter((f) => !pics.includes(f));
    if (pics.length) await addImages(pics, at);
    const made: El[] = [];
    let tooBig = 0;
    for (const f of rest) {
      const blob = await saveFile(f);
      if (!blob) {
        tooBig++;
        continue;
      }
      const c = at ?? centre();
      const n = made.length;
      // pictures, video, sound and PDFs open up in place; any card can be turned into a link from its menu
      const kind = fileKind(f.type, f.name);
      const size = kind === "other" ? { w: 240, h: 32 } : kind === "audio" ? { w: 320, h: 80 } : kind === "pdf" ? { w: 360, h: 460 } : { w: 360, h: 260 };
      const el: El = { t: "file", id: newId(), blob, name: f.name, mime: f.type, x: snap(c.x - size.w / 2 + n * 24), y: snap(c.y - size.h / 2 + n * 80), ...size, ...(kind === "other" ? {} : { embed: true }) };
      made.push(el);
    }
    if (made.length) {
      commit(made.reduce(D.add, docRef.current), docRef.current);
      setSel(made.map((e) => e.id));
      setTool("select");
    }
    if (tooBig) setNotice(`${tooBig === 1 ? "That file" : "Those files"} couldn't be added: empty, too large, or out of storage.`);
  }

  const imageUrl = (blob: string) => images.get(blob)?.data.data;
  function exportAs(kind: "png" | "svg") {
    exportDrawing(doc, (svg) => void saveDrawing(kind, svg));
  }
  async function saveDrawing(kind: "png" | "svg", svg: string) {
    const base = fileName(page.data.title || "drawing");
    if (kind === "svg") return download(`${base}.svg`, svg, "image/svg+xml");
    const blob = await toPng(svg).catch(() => null);
    if (!blob) return setNotice("Couldn't make a PNG of this drawing.");
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: `${base}.png` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── view helpers

  const rectOfView = () => root.current?.getBoundingClientRect() ?? ({ left: 0, top: 0, width: 800, height: 600 } as DOMRect);
  function toCanvas(e: { clientX: number; clientY: number }): Pt {
    const r = rectOfView();
    return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k };
  }
  function centre(): Pt {
    const r = rectOfView();
    return { x: (r.width / 2 - view.x) / view.k, y: (r.height / 2 - view.y) / view.k };
  }
  const zoomBy = (f: number) => {
    const r = rectOfView();
    setView((v) => D.zoomAt(v, v.k * f, r.width / 2, r.height / 2));
  };
  const fit = (ids?: string[]) => {
    const r = rectOfView();
    setView(D.fitView(D.contentBounds(doc, ids?.length ? ids : undefined, measure), r.width, r.height, 80, ids?.length ? 2 : 1));
  };
  const done = () => !keepTool && setTool("select");

  // ── pointer

  const grab = 7 / view.k;
  const look = (e: { color?: string; weight?: D.Weight }) => ({ ...(defaults.color ? { color: defaults.color } : {}), ...(defaults.weight && defaults.weight !== 2 ? { weight: defaults.weight } : {}), ...e });

  function startPinch() {
    const [a, b] = [...fingers.current.values()];
    const r = rectOfView();
    pinch.current = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, view };
    // a second finger turns whatever the first one started into a pinch
    drag.current = null;
    setDraft(null);
    setErasing(new Set());
  }

  return {
    addImages,
    addAny,
    imageUrl,
    exportAs,
    rectOfView,
    toCanvas,
    zoomBy,
    fit,
    done,
    grab,
    look,
    startPinch,
  };
}
