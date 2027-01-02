import { useEffect, type RefObject } from "react";
import "./product-motion.css";

/** Decorative feedback is independent of the editor's DOM and selection. */
function motionEnabled() {
  if (typeof document === "undefined") return false;
  const mode = document.documentElement.dataset.motion;
  if (mode === "full" || mode === "subtle") return true;
  if (mode === "reduced" || mode === "off") return false;
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function motionRect(rect: Pick<DOMRect, "left" | "top" | "width" | "height">, kind: "insert" | "highlight" | "copy" | "paste" | "select" | "fill" | "sort" | "chart" | "save" | "drop" | "export") {
  if (!motionEnabled() || !rect.width || !rect.height || !Number.isFinite(rect.left) || !Number.isFinite(rect.top)) return;
  const mark = document.createElement("span");
  mark.className = "suite-motion-mark";
  mark.dataset.kind = kind;
  mark.setAttribute("aria-hidden", "true");
  Object.assign(mark.style, {
    left: `${rect.left}px`, top: `${rect.top}px`,
    width: `${Math.max(12, rect.width)}px`, height: `${Math.max(12, rect.height)}px`,
  });
  document.body.append(mark);
  mark.addEventListener("animationend", () => mark.remove(), { once: true });
  window.setTimeout(() => mark.remove(), 1100);
}

export function motionElement(element: Element | null | undefined, kind: Parameters<typeof motionRect>[1]) {
  if (element) motionRect(element.getBoundingClientRect(), kind);
}

export function sheetSelectionMotion(stage: HTMLElement | null, kind: Parameters<typeof motionRect>[1]) {
  if (!stage) return;
  const outlines = stage.querySelectorAll<HTMLElement>(".ic-worksheet-area-outline, .ic-worksheet-cell-outline");
  for (const outline of outlines) {
    const rect = outline.getBoundingClientRect();
    if (rect.width && rect.height && getComputedStyle(outline).visibility !== "hidden") {
      motionRect(rect, kind);
      return;
    }
  }
}

/** IronCalc exposes its rendered selection as an HTML outline over the canvas. */
export function useSheetMotion(stage: RefObject<HTMLDivElement | null>, enabled: boolean) {
  useEffect(() => {
    const root = stage.current;
    if (!enabled || !root) return;
    let down = false;
    let frame = 0;
    const feedback = (kind: Parameters<typeof motionRect>[1]) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        sheetSelectionMotion(root, kind);
      });
    };
    const pointerDown = (e: PointerEvent) => {
      down = e.target instanceof Element && !!e.target.closest(".ic-workbook-container, canvas, .ic-worksheet-cell-outline");
    };
    const pointerUp = () => {
      if (down) feedback("select");
      down = false;
    };
    const keyUp = (e: KeyboardEvent) => {
      if (e.key.startsWith("Arrow") && e.target instanceof Node && root.contains(e.target)) feedback("select");
    };
    const clipboard = (e: Event) => {
      if (e.target instanceof Node && root.contains(e.target)) feedback(e.type === "paste" ? "paste" : "copy");
    };
    root.addEventListener("pointerdown", pointerDown, true);
    window.addEventListener("pointerup", pointerUp);
    root.addEventListener("keyup", keyUp);
    document.addEventListener("copy", clipboard);
    document.addEventListener("paste", clipboard);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("pointerdown", pointerDown, true);
      window.removeEventListener("pointerup", pointerUp);
      root.removeEventListener("keyup", keyUp);
      document.removeEventListener("copy", clipboard);
      document.removeEventListener("paste", clipboard);
    };
  }, [stage, enabled]);
}

export function foldDocument() {
  if (!motionEnabled()) return;
  const sheet = document.querySelector<HTMLElement>(".doc-sheet");
  if (!sheet) return;
  const rect = sheet.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const scale = Math.min(0.48, 320 / rect.width, 380 / rect.height);
  const ghost = document.createElement("div");
  ghost.className = "suite suite-document-fold";
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  const copy = sheet.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  copy.querySelectorAll("[id]").forEach(el => el.removeAttribute("id"));
  Object.assign(copy.style, { position: "absolute", left: "0", top: "0", margin: "0", width: rect.width + "px", height: rect.height + "px", transform: `scale(${scale})`, transformOrigin: "top left" });
  Object.assign(ghost.style, { left: rect.left + "px", top: rect.top + "px", width: rect.width * scale + "px", height: rect.height * scale + "px" });
  ghost.append(copy);
  document.body.append(ghost);
  ghost.addEventListener("animationend", () => ghost.remove(), { once: true });
  window.setTimeout(() => ghost.remove(), 850);
}

export function openFolderMotion() {
  if (!motionEnabled()) return;
  requestAnimationFrame(() => {
    const icon = document.querySelector<HTMLElement>('.folder-tree-row[data-on="true"] .folder-ico');
    if (!icon) return;
    const subtle = document.documentElement.dataset.motion === "subtle";
    icon.animate(subtle ? [{ opacity: .6 }, { opacity: 1 }] :
      [{ transform: "rotate(-12deg) scale(.9)" }, { transform: "rotate(0) scale(1.12)", offset: .6 }, { transform: "scale(1)" }],
      { duration: 260, easing: "ease-out" });
  });
}


// Keep the spreadsheet interactive while a short-lived bitmap of each old row moves
// to its new location. Never read pixel data or retain a copy after the animation.
export function animateSortedRows(stage: HTMLElement | null, order: number[], header: boolean, height: (row: number) => number) {
  if (!stage || !order.length || !Element.prototype.animate) return false;
  const area = stage.querySelector(".ic-worksheet-area-outline")?.getBoundingClientRect();
  if (!area || area.width < 8 || area.height < 8 || area.width * area.height > 900000) return false;
  const canvas = [...stage.querySelectorAll("canvas")].find(node => {
    const box = node.getBoundingClientRect();
    return box.left <= area.left && box.right >= area.right && box.top <= area.top && box.bottom >= area.bottom;
  });
  if (!canvas) return false;
  const layer = document.createElement("div");
  try {
    const box = canvas.getBoundingClientRect();
    const count = order.length + Number(header);
    const heights = Array.from({ length: count }, (_, i) => height(i));
    if (heights.some(h => h !== heights[0] || h <= 0) || area.height / count < 10) return false;
    const h = area.height / count;
    const sx = canvas.width / box.width, sy = canvas.height / box.height;
    layer.setAttribute("aria-hidden", "true");
    Object.assign(layer.style, {position:"fixed", pointerEvents:"none", overflow:"hidden", zIndex:"10000",
      left:area.left+"px", top:area.top + Number(header)*h+"px", width:area.width+"px", height:order.length*h+"px",
      background:"var(--color-paper, white)"});
    for (const [to, from] of order.entries()) {
      const strip = document.createElement("canvas");
      strip.width = Math.round(area.width * sx);
      strip.height = Math.round(h * sy);
      const ctx = strip.getContext("2d");
      if (!ctx) return false;
      ctx.drawImage(canvas, (area.left-box.left)*sx, (area.top-box.top+(from+Number(header))*h)*sy,
        area.width*sx, h*sy, 0, 0, strip.width, strip.height);
      Object.assign(strip.style, {position:"absolute", left:"0", top:to*h+"px", width:"100%", height:h+"px"});
      layer.append(strip);
      strip.animate([{translate:"0 "+(from-to)*h+"px"}, {translate:"0 0"}],
        { duration:280, easing:"cubic-bezier(.2,.8,.2,1)" });
    }
    document.body.append(layer);
    const remove = () => layer.remove();
    layer.animate([{opacity:1,offset:.8},{opacity:0}],{duration:340}).finished.then(remove,remove);
    return true;
  } catch {
    layer.remove();
    return false;
  }
}
