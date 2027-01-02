import { transformGroup } from "./geometry";

import { useEffect } from "react";

import { findPages } from "./find";

import { handleReaderKeydown } from "./shortcuts";

import type { ReaderProps } from "./useReaderState";
import type { useReaderState } from "./useReaderState";
import type { useReaderLayout } from "./useReaderLayout";
import type { useReaderMarks } from "./useReaderMarks";
import type { useReaderPosition } from "./useReaderPosition";
import type { useReaderNavigation } from "./useReaderNavigation";

export function useReaderShortcuts(previous: ReaderProps & ReturnType<typeof useReaderState> & ReturnType<typeof useReaderLayout> & ReturnType<typeof useReaderMarks> & ReturnType<typeof useReaderPosition> & ReturnType<typeof useReaderNavigation>) {
  const {
    popup,
    source,
    hide,
    tool,
    selected,
    query,
    results,
    setSkippedPages,
    attempt,
    busy,
    total,
    close,
    pane,
    grouped,
    batch,
    changeHistory,
    add,
    go,
    turn,
  } = previous;
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      handleReaderKeydown(e, {
        tool,
        hasGrouped: grouped.length > 0,
        hasSelection: selected.length > 0,
        rtl: Boolean(source?.epub?.rtl),
        total,
        close,
        nudgeGroup: (dx, dy) => batch(transformGroup(grouped, dx, dy)),
        showChrome: () => hide(false),
        openFind: () => pane("Find"),
        annotate: (withNote = false) => add("Highlight", withNote),
        changeHistory,
        go,
        turn,
      });
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  useEffect(() => {
    results([]);
    setSkippedPages(0);
    busy(Boolean(query.trim() && source));
    if (!query.trim() || !source) return;
    let cancel = false;
    const t = setTimeout(async () => {
      const { rows, skipped } = await findPages(
        query,
        total,
        async (i) => source.epub
          ? source.epub.section(i).textContent || ""
          : (await (await source.pdf!.getPage(i + 1)).getTextContent()).items.map((x) => ("str" in x ? x.str : "")).join(""),
        () => cancel,
        results,
      );
      if (!cancel) {
        results(rows);
        setSkippedPages(skipped);
        busy(false);
      }
    }, 250);
    return () => {
      cancel = true;
      clearTimeout(t);
    };
  }, [query, source, total, attempt]);
  function expand(el: Element, label: string) {
    const dialog = popup.current!;
    dialog.setAttribute("aria-label", label);
    const content = dialog.querySelector("article")!;
    const copy = el.cloneNode(true) as HTMLElement;
    copy.removeAttribute("style");
    copy.querySelectorAll("a").forEach((a) => a.removeAttribute("href"));
    content.replaceChildren(copy);
    dialog.showModal();
  }

  return {
    expand,
  };
}
