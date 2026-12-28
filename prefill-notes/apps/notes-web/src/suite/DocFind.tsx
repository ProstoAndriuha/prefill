import { useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { EditorGlyph } from "./EditorGlyph";
import { findText, replaceText } from "./docs-find";

// A decoration stays visible while typing in the panel, without changing the document or its selection.
const highlight = new PluginKey<DecorationSet>("doc-find");
const plugin = new Plugin({
  key: highlight,
  state: {
    init: () => DecorationSet.empty,
    apply: (tr, previous) => tr.docChanged ? DecorationSet.empty : tr.getMeta(highlight) ?? previous,
  },
  props: { decorations: (state) => highlight.getState(state) },
});

export function DocFind({ editor, close }: { editor: Editor; close: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [start, setStart] = useState(0);
  const doc = editor.state.doc;
  const matches = useMemo(() => findText(doc, query), [doc, query]);
  const index = Math.max(0, matches.findIndex((m) => m.from >= start));
  const current = matches[index];

  useEffect(() => {
    editor.registerPlugin(plugin);
    return () => { editor.unregisterPlugin(highlight); };
  }, [editor]);

  useEffect(() => {
    if (editor.isDestroyed || editor.state.doc !== doc) return;
    if (!current && highlight.getState(editor.state) === DecorationSet.empty) return;
    const mark = current ? Decoration.inline(current.from, current.to, { class: "doc-match" }) : null;
    editor.view.dispatch(editor.state.tr.setMeta(highlight, mark ? DecorationSet.create(doc, [mark]) : DecorationSet.empty));
    if (!editor.isFocused) editor.view.dom.querySelector(".doc-match")?.scrollIntoView({ block: "nearest" });
  }, [editor, current, doc]);

  function step(delta: number) {
    if (current) setStart(matches[(index + delta + matches.length) % matches.length].from);
  }
  function replace(all: boolean) {
    if (!current || !editor.isEditable || editor.state.doc !== doc) return;
    setStart(all ? 0 : current.from + replacement.length);
    editor.view.dispatch(replaceText(editor.state, all ? matches : [current], replacement));
    if (all || matches.length === 1) input.current?.focus();
  }

  return (
    <div className="doc-find" role="search" aria-label="Find and replace" onKeyDown={(e) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    }}>
      <div>
        <input ref={input} autoFocus aria-label="Find" placeholder="Find" value={query} onChange={(e) => {
          setQuery(e.target.value);
          setStart(0);
        }} onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) step(e.shiftKey ? -1 : 1);
        }} />
        <span role="status">{query && (current ? `${index + 1} of ${matches.length}` : "No matches")}</span>
        <button type="button" aria-label="Previous match" disabled={!current} onClick={() => step(-1)}><EditorGlyph name="chevron-left" /></button>
        <button type="button" aria-label="Next match" disabled={!current} onClick={() => step(1)}><EditorGlyph name="chevron-right" /></button>
        <button type="button" aria-label="Close find and replace" onClick={close}><EditorGlyph name="x" /></button>
      </div>
      <div>
        <input aria-label="Replace with" placeholder="Replace with" value={replacement} onChange={(e) => setReplacement(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) replace(false); }} />
        <button type="button" disabled={!current} onClick={() => replace(false)}>Replace</button>
        <button type="button" disabled={!current} onClick={() => replace(true)}>Replace all</button>
      </div>
    </div>
  );
}
