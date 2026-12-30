import type { Range } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";

export function findText(doc: Node, query: string, options?: { matchCase?: boolean }): Range[] {
  if (!query) return [];
  const flags = options?.matchCase ? "gu" : "giu";
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
  const matches: Range[] = [];
  let start = 0;
  let text = "";
  function flush() {
    for (const match of text.matchAll(pattern)) {
      const from = start + match.index;
      matches.push({ from, to: from + match[0].length });
    }
    text = "";
  }
  // Marks split adjacent text nodes. A gap in document positions is a real boundary.
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    if (pos !== start + text.length) {
      flush();
      start = pos;
    }
    text += node.text;
  });
  flush();
  return matches;
}

export function replaceText(state: EditorState, matches: Range[], replacement: string) {
  const tr = closeHistory(state.tr);
  // Work backwards so edits of different lengths do not shift the remaining ranges.
  for (const { from, to } of matches.slice().reverse()) {
    if (replacement) {
      tr.replaceWith(from, to, state.schema.text(replacement, state.doc.nodeAt(from)?.marks));
    } else {
      tr.delete(from, to);
    }
  }
  return tr;
}
