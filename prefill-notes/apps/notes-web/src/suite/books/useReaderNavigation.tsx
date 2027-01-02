import { motionLevel } from "../../reading-motion";

import { firstVisible } from "./position";

import { useEffect } from "react";

import type { ReaderProps } from "./useReaderState";
import type { useReaderState } from "./useReaderState";
import type { useReaderLayout } from "./useReaderLayout";
import type { useReaderMarks } from "./useReaderMarks";
import type { useReaderPosition } from "./useReaderPosition";

export function useReaderNavigation(previous: ReaderProps & ReturnType<typeof useReaderState> & ReturnType<typeof useReaderLayout> & ReturnType<typeof useReaderMarks> & ReturnType<typeof useReaderPosition>) {
  const {
    pdf,
    leafAt,
    source,
    page,
    setPage,
    prefs,
    hint,
    hintTimer,
    turnAnimation,
    turnFrame,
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
    total,
    layout,
    paginated,
    rtl,
    columnStep,
    spread,
    persist,
    go,
    saveTimer,
    turnRef,
  } = previous;

  function scrolled() {
    const el = scroll.current;
    if (!el) return;
    const last = restored.current;
    // Browsers emit scroll events for assignments and for layout changes.
    // Ignore those events while the requested coordinates still match.
    if (viewport.current && (viewport.current.width !== el.clientWidth || viewport.current.height !== el.clientHeight)) return;
    if (last && Math.abs(last.left - el.scrollLeft) < 1 && Math.abs(last.top - el.scrollTop) < 1) return;
    restored.current = null;
    clearTimeout(saveTimer.current);
    let n = currentPage.current,
      f = 0,
      c: number | undefined;
    if (paginated) {
      const step = columnStep(el);
      const count = Math.max(1, Math.round(el.scrollWidth / step));
      const index = Math.round(Math.abs(el.scrollLeft) / step);
      leafAt([index + 1, count]);
      f = index / count;
      c = firstVisible(el, !!rtl, n);
    } else {
      const first = Array.from(el.querySelectorAll<HTMLElement>("[data-page]")).find(
        (x) => x.offsetTop + x.offsetHeight > el.scrollTop + 16,
      );
      if (!first) return;
      n = Number(first.dataset.page);
      f = Math.max(0, (el.scrollTop - first.offsetTop) / first.offsetHeight);
      c = pdf ? undefined : firstVisible(el, !!rtl, n);
      setPage(n);
    }
    // Retain the latest visible passage immediately, even if rotation occurs
    // before the deferred save. Only the storage update is debounced.
    currentPage.current = n;
    pos.current = f;
    character.current = c;
    const token = navigation.current;
    saveTimer.current = window.setTimeout(() => {
      if (token === navigation.current) persist(n, f, c);
    }, 120);
  }
  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
      cancelAnimationFrame(restoreFrame.current);
    },
    [],
  );
  function animateTurn(dir: number) {
    if (
      !source?.epub ||
      layout === "Continuous" ||
      prefs.vertical ||
      prefs.transition === "Instant" ||
      motionLevel() === "reduced"
    )
      return;
    turnAnimation.current?.cancel();
    cancelAnimationFrame(turnFrame.current);
    const fromRight = dir > 0 !== !!rtl;
    hint(fromRight ? "right" : "left");
    clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => hint(""), 220);
    // Wait for the new chapter or column to be in place before animating it.
    turnFrame.current = requestAnimationFrame(() => {
      turnFrame.current = requestAnimationFrame(() => {
        const el = scroll.current;
        if (!el?.animate) return;
        const frames =
          prefs.transition === "Fade" || motionLevel() === "subtle"
            ? [{ opacity: 0.45 }, { opacity: 1 }]
            : [
                { opacity: 0.72, transform: "translateX(" + (fromRight ? 16 : -16) + "px)" },
                { opacity: 1, transform: "translateX(0)" },
              ];
        turnAnimation.current = el.animate(frames, { duration: 210, easing: "ease-out" });
      });
    });
  }
  function turn(dir: number) {
    const el = scroll.current;
    if (!el) return;
    if (captureNavigation.current) {
      queuedTurns.current.push(dir);
      return;
    }
    if (paginated) {
      const step = columnStep(el),
        next = Math.round(Math.abs(el.scrollLeft) / step) + dir;
      if (next >= 0 && next * step < el.scrollWidth - 2) {
        clearTimeout(saveTimer.current);
        ++navigation.current;
        el.scrollLeft = (rtl ? -1 : 1) * next * step;
        restored.current = { left: el.scrollLeft, top: el.scrollTop };
        viewport.current = { width: el.clientWidth, height: el.clientHeight };
        captureNavigation.current = false;
        cancelAnimationFrame(restoreFrame.current);
        const count = Math.max(1, Math.round(el.scrollWidth / step));
        leafAt([next + 1, count]);
        persist(currentPage.current, next / count, firstVisible(el, !!rtl, currentPage.current));
        animateTurn(dir);
        return;
      }
      if (currentPage.current + dir >= 0 && currentPage.current + dir < total) {
        go(currentPage.current + dir, dir < 0 ? 1 : 0);
        animateTurn(dir);
      }
      return;
    }
    if ((dir === 1 && el.scrollHeight - el.scrollTop > el.clientHeight + 3) || (dir === -1 && el.scrollTop > 3)) {
      el.scrollBy(0, dir * Math.max(40, el.clientHeight - 42));
      return;
    }
    const next = page + dir * (spread && !(prefs.offsetCover && (page === 0 || (page === 1 && dir < 0))) ? 2 : 1);
    if (next >= 0 && next < total) {
      go(next, dir === -1 && !pdf ? 1 : 0);
      animateTurn(dir);
    }
  }

  turnRef.current = turn;
  return {
    scrolled,
    turn,
  };
}
