import type { Editor } from "@tiptap/react";
import type { DocTextFormatAttrs, DocTextFormatKey } from "./docs-schema-format";

/** Update only the specified DocTextFormat keys on every text node in selection without clobbering mixed attrs. */
export function updateTextFormat(editor: Editor, patch: DocTextFormatAttrs) {
  const type = editor.schema.marks.docTextFormat;
  if (!type) return;
  const { state, view } = editor;
  const { selection } = state;

  const mergeAttrs = (existing: DocTextFormatAttrs | undefined): DocTextFormatAttrs | null => {
    const next: DocTextFormatAttrs = { ...(existing ?? {}) };
    for (const [k, v] of Object.entries(patch) as [DocTextFormatKey, string | null | undefined][]) {
      if (v === null || v === undefined || v === "") delete next[k];
      else next[k] = v;
    }
    // Strip any null/empty leftovers
    for (const k of Object.keys(next) as DocTextFormatKey[]) {
      if (!next[k]) delete next[k];
    }
    return Object.keys(next).length ? next : null;
  };

  if (selection.empty) {
    const activeMarks = state.storedMarks ?? selection.$from.marks();
    const existingMark = activeMarks.find((m) => m.type === type);
    const merged = mergeAttrs(existingMark?.attrs as DocTextFormatAttrs | undefined);
    const nextMarks = activeMarks.filter((m) => m.type !== type);
    if (merged) nextMarks.push(type.create(merged));
    view.dispatch(state.tr.setStoredMarks(nextMarks));
    view.focus();
    return;
  }

  const tr = state.tr;
  const { from, to } = selection;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return;
    const start = Math.max(pos, from);
    const end = Math.min(pos + node.nodeSize, to);
    if (start >= end) return;
    const existingMark = node.marks.find((m) => m.type === type);
    const merged = mergeAttrs(existingMark?.attrs as DocTextFormatAttrs | undefined);
    if (existingMark) tr.removeMark(start, end, type);
    if (merged) tr.addMark(start, end, type.create(merged));
  });
  if (tr.steps.length) {
    view.dispatch(tr);
  }
  view.focus();
}
