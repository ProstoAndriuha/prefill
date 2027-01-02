import { type PointerEvent as RPointerEvent } from "react";

import * as D from "../notes/draw";
import type { Arrow, El, Label, Shape } from "../notes/draw";

import { Corner, measure, newId, normRect } from "./canvas-tools";
import type { CanvasProps } from "./useCanvasState";
import type { useCanvasState } from "./useCanvasState";
import type { useCanvasHistory } from "./useCanvasHistory";
import type { useCanvasFiles } from "./useCanvasFiles";

export function useCanvasPointers(previous: CanvasProps
  & ReturnType<typeof useCanvasState>
  & ReturnType<typeof useCanvasHistory>
  & ReturnType<typeof useCanvasFiles>) {
  const {
    root,
    files,
    doc,
    setDoc,
    view,
    setView,
    tool,
    sel,
    setSel,
    draft,
    setDraft,
    setMarquee,
    setErasing,
    setHover,
    edit,
    setEdit,
    space,
    defaults,
    drag,
    fingers,
    pinch,
    docRef,
    pointer,
    snap,
    commit,
    only,
    pick,
    finishEdit,
    rectOfView,
    toCanvas,
    done,
    grab,
    look,
    startPinch,
  } = previous;
  function onPointerDown(e: RPointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch") {
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.current.size >= 2) {
        root.current?.setPointerCapture(e.pointerId);
        if (fingers.current.size === 2) startPinch();
        return;
      }
    }
    if (edit) {
      finishEdit();
      return;
    }
    root.current?.focus({ preventScroll: true });
    if (e.button === 2) return;
    const p = toCanvas(e);
    const t = e.target as HTMLElement;
    root.current!.setPointerCapture(e.pointerId);

    if (e.button === 1 || tool === "hand" || space) {
      drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, view };
      return;
    }
    if (tool === "select") {
      if (t.dataset.corner && only) {
        const r = D.rectOf(only);
        if (r) drag.current = { kind: "resize", base: doc, id: only.id, corner: t.dataset.corner as Corner, rect: r };
        return;
      }
      if (t.dataset.end && only?.t === "arrow") {
        drag.current = { kind: "end", base: doc, id: only.id, which: t.dataset.end as "a" | "b" };
        return;
      }
      const id = D.hit(doc, p, grab, measure);
      if (id) {
        const grp = D.withGroups(doc, [id]);
        const ids = e.shiftKey ? (sel.includes(id) ? sel.filter((s) => !grp.includes(s)) : [...new Set([...sel, ...grp])]) : sel.includes(id) ? sel : grp;
        setSel(ids);
        if (ids.includes(id)) drag.current = { kind: "move", base: doc, ids, start: p, lead: D.contentBounds(doc, ids, measure)!, moved: false };
      } else if (e.pointerType === "touch") {
        // one finger on empty board moves around, the way every touch canvas does
        setSel([]);
        drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, view };
      } else {
        if (!e.shiftKey) setSel([]);
        drag.current = { kind: "marquee", start: p, keep: e.shiftKey ? sel : [] };
      }
      return;
    }
    if (tool === "eraser") {
      const hit = new Set<string>();
      const id = D.hit(doc, p, grab, measure);
      if (id) hit.add(id);
      drag.current = { kind: "erase", hit };
      setErasing(new Set(hit));
      setSel([]);
    } else if (tool === "rect" || tool === "diamond" || tool === "ellipse" || tool === "sticky") drag.current = { kind: "make", tool, start: { x: snap(p.x), y: snap(p.y) } };
    else if (tool === "arrow" || tool === "line") {
      const g = D.glue(doc, p, 14 / view.k);
      const a: D.End = g ? { x: p.x, y: p.y, ...g } : { x: snap(p.x), y: snap(p.y) };
      drag.current = { kind: "arrow", start: a, head: tool === "arrow" };
      setDraft({ t: "arrow", id: "draft", a, b: a, label: "", dashed: false, head: tool === "arrow", ...look({}) });
    } else if (tool === "pen") {
      drag.current = { kind: "pen", pts: [p] };
      setDraft({ t: "pen", id: "draft", pts: [p.x, p.y, p.x, p.y], ...look({}) });
    } else if (tool === "text") {
      const el: Label = { t: "text", id: newId(), x: snap(p.x), y: snap(p.y), text: "", size: 2, bold: false, ...(defaults.color ? { color: defaults.color } : {}) };
      commit(D.add(doc, el));
      done();
      setSel([el.id]);
      setEdit({ id: el.id, text: "" });
      e.preventDefault();
    } else if (tool === "image") files.current?.click();
  }

  function onPointerMove(e: RPointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch" && fingers.current.has(e.pointerId)) {
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pc = pinch.current;
      if (pc && fingers.current.size >= 2) {
        const [a, b] = [...fingers.current.values()];
        const r = rectOfView();
        const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
        const z = D.zoomAt(pc.view, pc.view.k * (d / pc.d), pc.mx, pc.my);
        setView({ ...z, x: z.x + mx - pc.mx, y: z.y + my - pc.my });
        return;
      }
    }
    const d = drag.current;
    const p = toCanvas(e);
    pointer.current = p;
    if (!d) {
      if (tool === "select" && !space && !(e.target as HTMLElement).closest("[data-ui]")) {
        const id = D.hit(doc, p, grab, measure);
        setHover((h) => (h === id ? h : id));
      } else setHover((h) => (h === null ? h : null));
      return;
    }
    switch (d.kind) {
      case "pan":
        setView({ ...d.view, x: d.view.x + e.clientX - d.sx, y: d.view.y + e.clientY - d.sy });
        break;
      case "move": {
        let dx = p.x - d.start.x, dy = p.y - d.start.y;
        if (!d.moved && Math.hypot(dx, dy) * view.k < 3) return;
        d.moved = true;
        dx = snap(d.lead.x + dx) - d.lead.x;
        dy = snap(d.lead.y + dy) - d.lead.y;
        setDoc(D.move(d.base, d.ids, dx, dy));
        break;
      }
      case "marquee": {
        const r = normRect(d.start, p);
        setMarquee(r);
        pick([...new Set([...d.keep, ...D.within(doc, r, measure)])]);
        break;
      }
      case "resize": {
        const { rect: r, corner } = d;
        const el = D.byId(d.base, d.id)!;
        const min = D.GRID * 3;
        const W = corner.includes("w"), E = corner.includes("e"), N = corner.includes("n"), S = corner.includes("s");
        let x1 = r.x, x2 = r.x + r.w, y1 = r.y, y2 = r.y + r.h;
        if (W) x1 = Math.min(snap(p.x), x2 - min);
        if (E) x2 = Math.max(snap(p.x), x1 + min);
        if (N) y1 = Math.min(snap(p.y), y2 - min);
        if (S) y2 = Math.max(snap(p.y), y1 + min);
        if (el.t === "image") {
          // pictures keep their proportions: the width leads, the height follows
          const h = Math.max(16, Math.round(((x2 - x1) * r.h) / r.w));
          if (N) y1 = y2 - h;
          else y2 = y1 + h;
        }
        setDoc(D.update(d.base, d.id, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } as Partial<El>));
        break;
      }
      case "end": {
        const arrow = D.byId(d.base, d.id);
        const other = arrow && arrow.t === "arrow" ? D.endPoint(d.base, d.which === "a" ? arrow.b : arrow.a) : undefined;
        const g = D.glue(d.base, p, 14 / view.k, d.id, other);
        setDoc(D.setEnd(d.base, d.id, d.which, g ? { x: p.x, y: p.y, ...g } : { x: snap(p.x), y: snap(p.y) }));
        break;
      }
      case "make": {
        const r = normRect(d.start, { x: snap(p.x), y: snap(p.y) });
        if (r.w < 8 && r.h < 8) return;
        setDraft(d.tool === "sticky" ? { t: "sticky", id: "draft", ...r, text: "" } : { t: "box", id: "draft", ...r, title: "", sub: "", style: "plain", shape: d.tool === "rect" ? undefined : (d.tool as Shape), ...look({}) });
        break;
      }
      case "arrow": {
        const g = D.glue(doc, p, 14 / view.k, undefined, D.endPoint(doc, d.start));
        const b: D.End = g ? { x: p.x, y: p.y, ...g } : { x: snap(p.x), y: snap(p.y) };
        setDraft({ t: "arrow", id: "draft", a: d.start, b, label: "", dashed: false, head: d.head, ...look({}) });
        break;
      }
      case "pen": {
        d.pts.push(p);
        setDraft({ t: "pen", id: "draft", pts: d.pts.flatMap((q) => [q.x, q.y]), ...look({}) });
        break;
      }
      case "erase": {
        const id = D.hit(doc, p, grab * 1.5, measure);
        if (id && !d.hit.has(id)) {
          d.hit.add(id);
          setErasing(new Set(d.hit));
        }
        break;
      }
    }
  }

  function onPointerUp(e: RPointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch") {
      fingers.current.delete(e.pointerId);
      if (pinch.current) {
        if (fingers.current.size < 2) pinch.current = null;
        drag.current = null;
        if (root.current?.hasPointerCapture(e.pointerId)) root.current.releasePointerCapture(e.pointerId);
        return;
      }
    }
    const d = drag.current;
    drag.current = null;
    if (root.current?.hasPointerCapture(e.pointerId)) root.current.releasePointerCapture(e.pointerId);
    if (!d) return;
    const p = toCanvas(e);
    switch (d.kind) {
      case "move":
      case "resize":
      case "end":
        commit(docRef.current, d.base);
        break;
      case "marquee":
        setMarquee(null);
        break;
      case "erase":
        setErasing(new Set());
        if (d.hit.size) commit(D.remove(doc, d.hit));
        break;
      case "make": {
        const r = normRect(d.start, { x: snap(p.x), y: snap(p.y) });
        const click = r.w < 8 && r.h < 8;
        const size = d.tool === "sticky" ? { w: 240, h: 112 } : { w: 160, h: 72 };
        const min = d.tool === "sticky" ? { w: 96, h: 64 } : { w: 48, h: 32 };
        const geo = click ? { x: d.start.x, y: d.start.y, ...size } : { x: r.x, y: r.y, w: Math.max(r.w, min.w), h: Math.max(r.h, min.h) };
        const el: El = d.tool === "sticky"
          ? { t: "sticky", id: newId(), ...geo, text: "" }
          : { t: "box", id: newId(), ...geo, title: "", sub: "", style: "plain", ...(d.tool === "rect" ? {} : { shape: d.tool }), ...look({}), ...(defaults.fill ? { fill: defaults.fill } : {}) };
        setDraft(null);
        commit(D.add(doc, el));
        done();
        setSel([el.id]);
        setEdit({ id: el.id, text: "" });
        break;
      }
      case "arrow": {
        const cur = draft?.t === "arrow" ? draft : null;
        setDraft(null);
        if (!cur) break;
        const a = D.endPoint(doc, cur.a), b = D.endPoint(doc, cur.b);
        if (Math.hypot(a.x - b.x, a.y - b.y) < 12) break;
        const el: Arrow = { ...cur, id: newId(), ...(!cur.head ? { straight: true } : {}) };
        commit(D.add(doc, el));
        setSel([el.id]);
        done();
        break;
      }
      case "pen": {
        setDraft(null);
        const pts = D.simplify(d.pts, 0.8 / view.k);
        if (pts.length < 2 && Math.hypot(d.pts[0].x - p.x, d.pts[0].y - p.y) < 1) pts.push({ x: pts[0].x + 0.1, y: pts[0].y });
        if (pts.length < 2) break;
        const el: El = { t: "pen", id: newId(), pts: pts.flatMap((q) => [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10]), ...look({}) };
        commit(D.add(doc, el));
        break; // stays on the pen, so a drawing can be made in strokes
      }
    }
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
  };
}
