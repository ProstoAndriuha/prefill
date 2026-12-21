import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";

const KEY = new PluginKey<ProgressState>("checklistProgress");

type ProgressState = { decos: DecorationSet; hidden: Set<number> };

/** A small pixel progress chip that sits after a heading whose next block is a checklist. Clicking it hides or shows completed items. */
function chip(done: number, total: number, filtered: boolean, onToggle: () => void): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "task-progress" + (done === total ? " done" : "") + (filtered ? " filtering" : "");
  el.contentEditable = "false";
  el.setAttribute("aria-label", `${done} of ${total} checklist items done. ${filtered ? "Show" : "Hide"} completed items.`);
  el.setAttribute("aria-pressed", String(filtered));
  el.title = filtered ? "Show completed items" : "Hide completed items";
  const bar = document.createElement("span");
  bar.className = "tp-bar";
  const shown = Math.min(total, 8);
  const filled = done >= total ? shown : Math.round((done / total) * shown);
  for (let i = 0; i < shown; i++) {
    const s = document.createElement("i");
    if (i < filled) s.className = "on";
    bar.append(s);
  }
  el.append(bar, document.createTextNode(`${done}/${total}`));
  el.addEventListener("mousedown", (e) => e.preventDefault());
  el.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onToggle();
  });
  return el;
}

function build(doc: PMNode, hidden: Set<number>, onToggle: (offset: number) => void): DecorationSet {
  const decos: Decoration[] = [];
  doc.forEach((node, offset, index) => {
    if (node.type.name !== "heading") return;
    const after = doc.maybeChild(index + 1);
    if (!after || after.type.name !== "taskList") return;
    let total = 0;
    let done = 0;
    after.descendants((n) => {
      if (n.type.name === "taskItem") {
        total++;
        if (n.attrs.checked) done++;
      }
    });
    if (!total) return;
    const filtered = hidden.has(offset) && done > 0;
    if (filtered) decos.push(Decoration.node(offset + node.nodeSize, offset + node.nodeSize + after.nodeSize, { class: "task-list-filtered" }));
    decos.push(
      Decoration.widget(offset + node.nodeSize - 1, () => chip(done, total, filtered, () => onToggle(offset)), {
        side: 1,
        key: `tp-${offset}-${done}-${total}-${filtered ? "h" : "s"}`,
        ignoreSelection: true,
      }),
    );
  });
  return DecorationSet.create(doc, decos);
}

/** Shows `done/total` beside headings that introduce a checklist, updating as boxes are ticked. */
export const ChecklistProgress = Extension.create({
  name: "checklistProgress",
  addProseMirrorPlugins() {
    const editor = this.editor;
    const toggle = (offset: number) => {
      const view = editor.view;
      view.dispatch(view.state.tr.setMeta(KEY, { toggle: offset }));
    };
    return [
      new Plugin<ProgressState>({
        key: KEY,
        state: {
          init: (_cfg, { doc }) => ({ decos: build(doc, new Set(), toggle), hidden: new Set() }),
          apply: (tr, old, _oldState, newState) => {
            let hidden = old.hidden;
            const meta = tr.getMeta(KEY) as { toggle?: number } | undefined;
            if (meta && typeof meta.toggle === "number") {
              hidden = new Set(hidden);
              if (hidden.has(meta.toggle)) hidden.delete(meta.toggle);
              else hidden.add(meta.toggle);
            }
            if (tr.docChanged || hidden !== old.hidden) return { decos: build(newState.doc, hidden, toggle), hidden };
            return old;
          },
        },
        props: {
          decorations(state) {
            return KEY.getState(state)?.decos ?? null;
          },
        },
      }),
    ];
  },
});
