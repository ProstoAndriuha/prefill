import * as D from "../notes/draw";
import type { Arrow, Box, Doc, El } from "../notes/draw";

import { HISTORY, CLIP_KEY, measure, newId } from "./canvas-tools";
import type { CanvasProps } from "./useCanvasState";
import type { useCanvasState } from "./useCanvasState";

export function useCanvasHistory(previous: CanvasProps
  & ReturnType<typeof useCanvasState>) {
  const {
    root,
    doc,
    setDoc,
    setTool,
    sel,
    setSel,
    edit,
    setEdit,
    setNotice,
    setHist,
    defaults,
    setDefaults,
    undo,
    redo,
    emitted,
    docRef,
    onChangeRef,
    pointer,
    snap,
  } = previous;
  function emit(next: Doc) {
    const text = D.serialize(next);
    emitted.current = text;
    onChangeRef.current({ body: text });
  }

  /** Replace the drawing and record it for undo. `prev` is what to undo back to. */
  function commit(next: Doc, prev: Doc = docRef.current) {
    if (next === prev) return;
    setNotice("");
    undo.current = [...undo.current.slice(-(HISTORY - 1)), prev];
    redo.current = [];
    setHist({ undo: undo.current.length, redo: 0 });
    setDoc(next);
    emit(next);
  }

  function travel(from: React.MutableRefObject<Doc[]>, to: React.MutableRefObject<Doc[]>) {
    const target = from.current.pop();
    if (!target) return;
    to.current.push(docRef.current);
    setDoc(target);
    emit(target);
    setSel((s) => s.filter((id) => target.els.some((e) => e.id === id)));
    setHist({ undo: undo.current.length, redo: redo.current.length });
  }
  const doUndo = () => travel(undo, redo);
  const doRedo = () => travel(redo, undo);

  const selected = doc.els.filter((e) => sel.includes(e.id));
  const only = selected.length === 1 ? selected[0] : null;
  const pick = (ids: string[]) => setSel(D.withGroups(docRef.current, ids));

  function deleteSel() {
    if (!sel.length) return;
    commit(D.remove(doc, sel));
    setSel([]);
  }
  function duplicateSel() {
    if (!sel.length) return;
    const { doc: next, ids } = D.duplicate(doc, sel, newId);
    commit(next);
    setSel(ids);
  }
  const reorderSel = (to: "front" | "back") => sel.length && commit(D.reorder(doc, sel, to));

  function copySel(cut = false) {
    if (!sel.length) return;
    sessionStorage.setItem(CLIP_KEY, JSON.stringify(doc.els.filter((e) => sel.includes(e.id))));
    if (cut) deleteSel();
  }
  function pasteClip(): boolean {
    let els: El[] = [];
    try {
      els = D.parse(`{"els":${sessionStorage.getItem(CLIP_KEY) ?? "[]"}}`).els;
    } catch {}
    if (!els.length) return false;
    const temp: Doc = { v: 1, els };
    const { doc: dup, ids } = D.duplicate(temp, els.map((e) => e.id), newId, 0);
    const fresh = dup.els.filter((e) => ids.includes(e.id));
    // land them at the pointer when it is over the board, else a little off from where they were
    const at = pointer.current;
    const b = D.contentBounds({ v: 1, els: fresh }, undefined, measure)!;
    const delta = at ? { x: snap(at.x - b.x), y: snap(at.y - b.y) } : { x: 16, y: 16 };
    const moved = D.move({ v: 1, els: fresh }, ids, delta.x, delta.y);
    commit({ ...doc, els: [...doc.els, ...moved.els] });
    setSel(ids);
    setTool("select");
    return true;
  }

  /** Style what is selected, and remember colour, fill and width for what is drawn next. */
  function style(patch: Record<string, unknown>) {
    const { color, fill, weight } = patch as typeof defaults;
    if ("color" in patch || "fill" in patch || "weight" in patch) setDefaults((d) => ({ ...d, ...("color" in patch ? { color } : {}), ...("fill" in patch ? { fill } : {}), ...("weight" in patch ? { weight } : {}) }));
    if (sel.length) commit(D.restyle(doc, sel, patch));
  }
  const groupSel = () => sel.length > 1 && commit(D.group(doc, sel, newId()));
  const ungroupSel = () => commit(D.ungroup(doc, sel));
  const lockSel = (locked: boolean) => {
    commit(D.restyle(doc, sel, { locked }));
    if (locked) setSel([]);
  };

  function startEdit(id: string) {
    const e = D.byId(doc, id);
    if (!e) return;
    const text = e.t === "box" ? (e.sub ? `${e.title}\n${e.sub}` : e.title) : e.t === "sticky" || e.t === "text" ? e.text : e.t === "arrow" ? e.label : null;
    if (text === null) return;
    setSel([id]);
    setEdit({ id, text });
  }

  function finishEdit(save = true) {
    const cur = edit;
    setEdit(null);
    root.current?.focus({ preventScroll: true });
    if (!cur) return;
    const e = D.byId(doc, cur.id);
    if (!e) return;
    const t = cur.text;
    if (e.t === "text" && (!save || !t.trim())) {
      if (e.text || save) commit(D.remove(doc, [e.id]));
      setSel([]);
      return;
    }
    if (!save) return;
    if (e.t === "box") {
      const [title, ...rest] = t.split("\n");
      commit(D.update<Box>(doc, e.id, { title, sub: rest.join("\n") }));
    } else if (e.t === "sticky" || e.t === "text") commit(D.update(doc, e.id, { text: t } as Partial<El>));
    else if (e.t === "arrow") commit(D.update<Arrow>(doc, e.id, { label: t }));
  }

  return {
    commit,
    doUndo,
    doRedo,
    selected,
    only,
    pick,
    deleteSel,
    duplicateSel,
    reorderSel,
    copySel,
    pasteClip,
    style,
    groupSel,
    ungroupSel,
    lockSel,
    startEdit,
    finishEdit,
  };
}
