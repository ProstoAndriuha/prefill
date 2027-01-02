import { inkSelection } from "../../reading-motion";

import { colors, type Mark } from "./model";

import type { ReaderProps } from "./useReaderState";
import type { useReaderState } from "./useReaderState";
import type { useReaderLayout } from "./useReaderLayout";

export function useReaderMarks(previous: ReaderProps & ReturnType<typeof useReaderState> & ReturnType<typeof useReaderLayout>) {
  const {
    panel,
    show,
    page,
    hide,
    accumulated,
    accumulate,
    relink,
    attach,
    group,
    choose,
    color,
    paint,
    selected,
    select,
    edit,
    highlight,
    undo,
    stack,
    redo,
    restack,
    scroll,
    bookRef,
    marks,
    update,
  } = previous;
  function clear() {
    select([]);
    getSelection()?.removeAllRanges();
  }
  function close() {
    highlight(undefined);
    attach("");
    show("");
    edit("");
    clear();
    choose("");
    hide(false);
    requestAnimationFrame(() => scroll.current?.focus({ preventScroll: true }));
  }
  function pane(name: string) {
    highlight(undefined);
    hide(false);
    edit("");
    show(panel === name ? "" : name);
    choose("");
    clear();
  }
  function store(next: Mark[]) {
    const removed = bookRef.current.marks
      .filter((m) => !next.some((x) => x.id === m.id))
      .map((m) => (m.deleted ? m : { ...m, deleted: true, updated: Date.now() }));
    update({ marks: [...next, ...removed] });
  }
  const grouped = marks.filter((m) => group.includes(m.id) && m.points);
  function batch(changes: Mark[]) {
    stack((s) => [...s.slice(-39), marks]);
    restack([]);
    const changed = new Map(changes.map((m) => [m.id, { ...m, updated: Date.now() }]));
    store(marks.map((m) => changed.get(m.id) || m));
  }
  function save(m: Mark, history = true) {
    const old = bookRef.current.marks.filter((x) => !x.deleted);
    if (history) {
      stack((s) => [...s.slice(-39), old]);
      restack([]);
    }
    store([...old.filter((x) => x.id !== m.id), { ...m, updated: Date.now() }]);
  }
  function changeHistory(forward: boolean) {
    const src = forward ? redo : undo;
    if (!src.length) return;
    (forward ? stack : restack)((s) => [...s, marks]);
    (forward ? restack : stack)(src.slice(0, -1));
    store(src.at(-1)!.map((m) => ({ ...m, updated: Date.now() })));
    clear();
    edit("");
  }
  function editor(m: Mark) {
    if (m.id === "find") {
      highlight(undefined);
      return;
    }
    paint(m.sketch ? colors.Ink : m.color);
    clear();
    hide(false);
    edit(m.id);
    show("Note");
    choose("");
  }
  function add(kind: string, note = false) {
    const segments = [...accumulated, ...selected].sort((a, b) => a.page - b.page || a.start - b.start);
    accumulate([]);
    if (relink) {
      const original = marks.find((m) => m.id === relink);
      if (original && selected.length) {
        save({
          ...original,
          segments,
          page: segments[0].page,
          quote: segments.map((p) => p.quote).join(" "),
          review: false,
        });
        attach("");
        clear();
        return;
      }
    }
    const m: Mark = {
      id: crypto.randomUUID(),
      page: segments[0]?.page ?? page,
      kind,
      color,
      updated: Date.now(),
      quote: segments.map((s) => s.quote).join(" "),
      segments,
    };
    if (kind === "Highlight" || kind === "Underline" || kind === "Strike" || kind === "Wavy") inkSelection();
    save(m);
    clear();
    if (note) editor(m);
  }

  return {
    clear,
    close,
    pane,
    grouped,
    batch,
    save,
    changeHistory,
    editor,
    add,
  };
}
