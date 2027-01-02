import { motionLevel } from "../../reading-motion";

import { firstVisible, atOffset } from "./position";

import { useEffect, useLayoutEffect } from "react";

import type { ReaderProps } from "./useReaderState";
import type { useReaderState } from "./useReaderState";
import type { useReaderLayout } from "./useReaderLayout";
import type { useReaderMarks } from "./useReaderMarks";

export function useReaderPosition(previous: ReaderProps & ReturnType<typeof useReaderState> & ReturnType<typeof useReaderLayout> & ReturnType<typeof useReaderMarks>) {
  const {
    book,
    pdf,
    leafAt,
    source,
    panel,
    show,
    page,
    setPage,
    remember,
    hide,
    prefs,
    editing,
    match,
    character,
    currentPage,
    restored,
    viewport,
    navigation,
    captureNavigation,
    queuedTurns,
    restoreFrame,
    scroll,
    pos,
    pending,
    bookRef,
    total,
    wide,
    fixed,
    continuous,
    paginated,
    rtl,
    columnStep,
    update,
    clear,
    saveTimer,
    restoreRef,
    turnRef,
  } = previous;
  function persist(n: number, f: number, c?: number) {
    currentPage.current = n;
    character.current = c;
    pos.current = f;
    if (bookRef.current.page !== n || Math.abs(bookRef.current.offset - f) > 0.001 || bookRef.current.character !== c)
      update({ page: n, offset: f, character: c, opened: Date.now() });
  }
  function restore(n: number, f: number) {
    const el = scroll.current;
    const target = el?.querySelector<HTMLElement>('[data-page="' + n + '"]');
    if (!el || !target) return;
    const text = target.querySelector(".bk-text");
    const anchor = !fixed && text && character.current != null ? atOffset(text, character.current) : null;
    const box = el.getBoundingClientRect();
    if (paginated) {
      const step = columnStep(el);
      // CSS columns omit the trailing gutter and the blank half of an odd spread.
      const count = Math.max(1, Math.ceil(((text?.scrollWidth || step) - 1) / step));
      target.style.setProperty("--bk-end", count * step - 1 + "px");
      const position = anchor?.height
        ? Math.floor((Math.abs(el.scrollLeft) + (rtl ? box.right - anchor.right : anchor.left - box.left)) / step)
        : Math.round(f * count);
      const index = Math.max(0, Math.min(count - 1, position));
      el.scrollLeft = (rtl ? -1 : 1) * step * index;
      leafAt([index + 1, count]);
    } else {
      el.scrollTop = anchor?.height
        ? el.scrollTop + anchor.top - box.top - 12
        : target.offsetTop + target.offsetHeight * f - (pdf ? 12 : 0);
    }
    restored.current = { left: el.scrollLeft, top: el.scrollTop };
    viewport.current = { width: el.clientWidth, height: el.clientHeight };
    // Capture only a deliberate navigation. A reflow can move this passage
    // into an earlier spread, but its original character must remain the anchor.
    if (captureNavigation.current) {
      captureNavigation.current = false;
      const c = !fixed ? firstVisible(el, !!rtl, n) : undefined;
      persist(n, f, c);
      if (queuedTurns.current.length) {
        const turns = queuedTurns.current.splice(0);
        const token = navigation.current;
        requestAnimationFrame(() => {
          if (token === navigation.current) turns.forEach((direction) => turnRef.current(direction));
        });
      }
    }
  }
  function go(n: number, f = 0, jump = false, id = "") {
    if (n < 0 || n >= total) return;
    clearTimeout(saveTimer.current);
    cancelAnimationFrame(restoreFrame.current);
    queuedTurns.current = [];
    const token = ++navigation.current;
    captureNavigation.current = !fixed;
    if (jump) remember([currentPage.current, pos.current]);
    pending.current = id;
    setPage(n);
    persist(n, f);
    clear();
    hide(false);
    if (jump) show("");
    restoreFrame.current = requestAnimationFrame(() => {
      if (token === navigation.current) restore(currentPage.current, pos.current);
    });
  }
  useLayoutEffect(() => {
    restore(page, pos.current);
  }, [source, prefs, wide, panel, continuous ? 0 : page]);
  useEffect(() => {
    if (!source || !pending.current) return;
    let tries = 0;
    const t = setInterval(() => {
      const id = pending.current;
      const target = Array.from(scroll.current?.querySelectorAll<HTMLElement>("[data-id]") || []).find(
        (e) => e.dataset.id === id,
      );
      if (target) {
        if (paginated) {
          const el = scroll.current!,
            b = target.getBoundingClientRect(),
            box = el.getBoundingClientRect();
          const index = Math.floor((Math.abs(el.scrollLeft) + (rtl ? box.right - b.right : b.left - box.left)) / el.clientWidth);
          el.scrollLeft = (rtl ? -1 : 1) * el.clientWidth * index;
        } else target.scrollIntoView({ block: "center" });
        if (motionLevel() !== "reduced")
          target.animate([{ opacity: 0.15 }, { opacity: 1 }], { duration: 500 });
      }
      if (target || tries++ > 20) {
        pending.current = "";
        clearInterval(t);
      }
    }, 100);
    return () => clearInterval(t);
  }, [page, source, panel, book.page, editing, match]);

  restoreRef.current = restore;
  return {
    persist,
    restore,
    go,
  };
}
