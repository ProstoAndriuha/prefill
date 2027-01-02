import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useContextMenu } from "../ContextMenu";

import * as D from "../notes/draw";
import type { Doc, El, Pt, Rect, View } from "../notes/draw";

import { Tool, Drag, measure, Props } from "./canvas-tools";
export type CanvasProps = Omit<Props, "files"> & { stored: Props["files"] };

export function useCanvasState(previous: CanvasProps) {
  const {
    page,
    onChange,
  } = previous;
  const { body } = page.data;
  const root = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const anyFiles = useRef<HTMLInputElement>(null);
  const cm = useContextMenu();
  const viewKey = `prefill-notes-view:${page.id}`;

  const [doc, setDoc] = useState<Doc>(() => D.parse(body));
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [tool, setTool] = useState<Tool>("select");
  const [keepTool, setKeepTool] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [draft, setDraft] = useState<El | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [erasing, setErasing] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [hist, setHist] = useState({ undo: 0, redo: 0 });
  const [space, setSpace] = useState(false);
  const [ready, setReady] = useState(false);
  const [snapOn, setSnapOn] = useState(true);
  const [defaults, setDefaults] = useState<{ color?: string; fill?: string; weight?: D.Weight }>({});

  const undo = useRef<Doc[]>([]);
  const redo = useRef<Doc[]>([]);
  const drag = useRef<Drag | null>(null);
  // touch: every finger on the board, and a two-finger pinch (zoom and pan together)
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; mx: number; my: number; view: View } | null>(null);
  const emitted = useRef(body);
  const docRef = useRef(doc);
  docRef.current = doc;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const pointer = useRef<Pt | null>(null);

  const snap = (n: number) => (snapOn ? D.snap(n) : Math.round(n));

  // A change that came from another device replaces the drawing.
  useEffect(() => {
    if (body === emitted.current) return;
    emitted.current = body;
    setDoc(D.parse(body));
    setSel([]);
  }, [body]);

  // First layout: restore this page's view, or fit the drawing.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    let saved: View | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(viewKey) ?? "null");
    } catch {}
    const ok = saved && [saved.x, saved.y, saved.k].every(Number.isFinite);
    setView(ok ? saved! : D.fitView(D.contentBounds(docRef.current, undefined, measure), el.clientWidth, el.clientHeight, 80, 1));
    setReady(true);
    root.current?.focus({ preventScroll: true });
  }, [viewKey]);
  useEffect(() => {
    if (ready) sessionStorage.setItem(viewKey, JSON.stringify(view));
  }, [view, ready, viewKey]);

  // Wheel: scroll pans, pinch or ctrl/cmd + wheel zooms toward the pointer.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const scale = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) setView((v) => D.zoomAt(v, v.k * Math.exp((-e.deltaY * scale) / 240), e.clientX - r.left, e.clientY - r.top));
      else setView((v) => ({ ...v, x: v.x - e.deltaX * scale, y: v.y - e.deltaY * scale }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  return {
    root,
    files,
    anyFiles,
    cm,
    doc,
    setDoc,
    view,
    setView,
    tool,
    setTool,
    keepTool,
    setKeepTool,
    sel,
    setSel,
    draft,
    setDraft,
    marquee,
    setMarquee,
    erasing,
    setErasing,
    hover,
    setHover,
    edit,
    setEdit,
    notice,
    setNotice,
    hist,
    setHist,
    space,
    setSpace,
    ready,
    snapOn,
    setSnapOn,
    defaults,
    setDefaults,
    undo,
    redo,
    drag,
    fingers,
    pinch,
    emitted,
    docRef,
    onChangeRef,
    pointer,
    snap,
  };
}
