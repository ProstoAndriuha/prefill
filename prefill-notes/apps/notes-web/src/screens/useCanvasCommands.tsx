import { useState } from "react";

import { type IconName } from "../icons";
import * as D from "../notes/draw";
import type { Label } from "../notes/draw";

import { fileKind } from "../notes/files";

import { KEY_TOOL, CLIP_KEY, measure, newId } from "./canvas-tools";
import type { CanvasProps } from "./useCanvasState";
import type { useCanvasState } from "./useCanvasState";
import type { useCanvasHistory } from "./useCanvasHistory";
import type { useCanvasFiles } from "./useCanvasFiles";
import type { useCanvasPointers } from "./useCanvasPointers";

export function useCanvasCommands(previous: CanvasProps
  & ReturnType<typeof useCanvasState>
  & ReturnType<typeof useCanvasHistory>
  & ReturnType<typeof useCanvasFiles>
  & ReturnType<typeof useCanvasPointers>) {
  const {
    onOpenPdf,
    files,
    anyFiles,
    cm,
    doc,
    view,
    tool,
    setTool,
    setKeepTool,
    sel,
    setSel,
    setEdit,
    setSpace,
    setSnapOn,
    defaults,
    pointer,
    snap,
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
    groupSel,
    ungroupSel,
    lockSel,
    startEdit,
    addImages,
    rectOfView,
    toCanvas,
    zoomBy,
    fit,
    grab,
  } = previous;
  function toggleEmbed(card: D.FileCard) {
    const on = !card.embed;
    const kind = fileKind(card.mime, card.name);
    const size = on ? (kind === "audio" ? { w: 320, h: 80 } : kind === "pdf" ? { w: 360, h: 460 } : { w: 360, h: 260 }) : { w: 240, h: 32 };
    commit(D.update<D.FileCard>(doc, card.id, { embed: on || undefined, ...size }));
  }

  const [viewing, setViewing] = useState<string | null>(null);
  function openCard(card: D.FileCard) {
    if (fileKind(card.mime, card.name) === "pdf") onOpenPdf(card.blob);
    else setViewing(card.blob);
  }

  function onDoubleClick(e: React.MouseEvent) {
    if (tool !== "select") return;
    const p = toCanvas(e);
    const id = D.hit(doc, p, grab, measure);
    if (id) {
      const hit = D.byId(doc, id);
      if (hit?.t === "file") return openCard(hit);
      return startEdit(id);
    }
    const el: Label = { t: "text", id: newId(), x: snap(p.x), y: snap(p.y), text: "", size: 2, bold: false, ...(defaults.color ? { color: defaults.color } : {}) };
    commit(D.add(doc, el));
    setSel([el.id]);
    setEdit({ id: el.id, text: "" });
  }

  const selectAll = () => pick(doc.els.filter((x) => !x.locked).map((x) => x.id));

  function onContextMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }) {
    const p = toCanvas(e);
    const id = D.hit(doc, p, grab, measure);
    if (id && !sel.includes(id)) pick([id]);
    const els = id ? D.withGroups(doc, sel.includes(id) ? sel : [id]).map((i) => D.byId(doc, i)!) : selected;
    const hasLocked = doc.els.some((x) => x.locked);
    const editable = id && ["box", "sticky", "text", "arrow"].includes(D.byId(doc, id)?.t ?? "");
    cm.show(
      e,
      id || sel.length
        ? [
            ...(els.length === 1 && els[0].t === "file" && fileKind(els[0].mime, els[0].name) !== "other"
              ? [{ label: els[0].embed ? "Show as a link" : "Show in place", icon: "file" as IconName, onSelect: () => toggleEmbed(els[0] as D.FileCard) }]
              : []),
            { label: "Edit text", icon: "edit", disabled: !editable, onSelect: () => id && startEdit(id) },
            { label: "Copy", icon: "copy", hint: "⌘C", onSelect: () => copySel() },
            { label: "Cut", hint: "⌘X", onSelect: () => copySel(true) },
            { label: "Duplicate", hint: "⌘D", onSelect: duplicateSel },
            "sep",
            { label: "Bring to front", icon: "front", hint: "]", onSelect: () => reorderSel("front") },
            { label: "Send to back", icon: "back", hint: "[", onSelect: () => reorderSel("back") },
            "sep",
            { label: els.length > 1 ? "Group" : "Group (select more first)", icon: "group", hint: "⌘G", disabled: els.length < 2, onSelect: groupSel },
            { label: "Ungroup", hint: "⇧⌘G", disabled: !els.some((x) => x.group), onSelect: ungroupSel },
            { label: "Lock", icon: "lock", hint: "⇧⌘L", onSelect: () => lockSel(true) },
            "sep",
            { label: "Delete", icon: "trash", hint: "Del", onSelect: deleteSel },
          ]
        : [
            { label: "Paste", hint: "⌘V", disabled: !sessionStorage.getItem(CLIP_KEY), onSelect: () => (pointer.current = p, pasteClip()) },
            { label: "Select all", hint: "⌘A", onSelect: selectAll },
            { label: "Fit drawing", icon: "fit", hint: "⇧1", onSelect: () => fit() },
            { label: "Add image…", icon: "image", onSelect: () => files.current?.click() },
            { label: "Add file…", icon: "file", onSelect: () => anyFiles.current?.click() },
            { label: "Unlock everything", icon: "lock", disabled: !hasLocked, onSelect: () => commit(D.restyle(doc, doc.els.map((x) => x.id), { locked: false })) },
          ],
    );
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      // the keyboard way to the right-click menu: at the selection, or the middle of the board
      const r = rectOfView();
      const b = sel.length ? D.contentBounds(doc, sel, measure) : null;
      onContextMenu({
        clientX: b ? r.left + view.x + (b.x + b.w / 2) * view.k : r.left + r.width / 2,
        clientY: b ? r.top + view.y + (b.y + b.h / 2) * view.k : r.top + r.height / 2,
        preventDefault: () => e.preventDefault(),
        stopPropagation: () => e.stopPropagation(),
      });
    } else if (e.code === "Space") {
      e.preventDefault();
      setSpace(true);
    } else if (mod && e.code === "KeyZ") {
      e.preventDefault();
      e.shiftKey ? doRedo() : doUndo();
    } else if (mod && e.code === "KeyY") {
      e.preventDefault();
      doRedo();
    } else if (mod && e.code === "KeyD") {
      e.preventDefault();
      duplicateSel();
    } else if (mod && e.code === "KeyA") {
      e.preventDefault();
      selectAll();
    } else if (mod && e.code === "KeyC") copySel();
    else if (mod && e.code === "KeyX") {
      e.preventDefault();
      copySel(true);
    } else if (mod && e.code === "KeyG") {
      e.preventDefault();
      e.shiftKey ? ungroupSel() : groupSel();
    } else if (mod && e.shiftKey && e.code === "KeyL") {
      e.preventDefault();
      lockSel(true);
    } else if (mod && e.code === "Digit0") {
      e.preventDefault();
      fit();
    } else if (mod && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      zoomBy(1.25);
    } else if (mod && e.key === "-") {
      e.preventDefault();
      zoomBy(0.8);
    } else if (mod || e.altKey) return;
    else if (e.shiftKey && e.code === "Digit1") fit();
    else if (e.shiftKey && e.code === "Digit2") fit(sel);
    else if (e.code === "KeyQ") setKeepTool((k) => !k);
    else if (e.code === "KeyG" && !e.shiftKey) setSnapOn((s) => !s);
    else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      deleteSel();
    } else if (e.key === "Escape") {
      setSel([]);
      setTool("select");
    } else if (e.key === "Enter" && only) {
      e.preventDefault();
      startEdit(only.id);
    } else if (e.key === "]") reorderSel("front");
    else if (e.key === "[") reorderSel("back");
    else if (e.key.startsWith("Arrow") && sel.length) {
      e.preventDefault();
      const s = e.shiftKey ? D.GRID * 4 : D.GRID;
      commit(D.move(doc, sel, e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0, e.key === "ArrowUp" ? -s : e.key === "ArrowDown" ? s : 0));
    } else if (KEY_TOOL[e.code] && !e.shiftKey) {
      const t = KEY_TOOL[e.code];
      setTool(t);
      if (t === "image") files.current?.click();
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    if ((e.target as HTMLElement).tagName === "TEXTAREA" || (e.target as HTMLElement).tagName === "INPUT") return;
    const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    e.preventDefault();
    if (imgs.length) void addImages(imgs, pointer.current ?? undefined);
    else pasteClip();
  }

  return {
    viewing,
    setViewing,
    onDoubleClick,
    onContextMenu,
    onKeyDown,
    onPaste,
  };
}
