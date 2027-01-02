import { useEffect, useRef, useState } from "react";

export function useBoardScroll(columnCount: number) {
  const scroller = useRef<HTMLDivElement>(null);
  const [nav, setNav] = useState({ left: false, right: false });
  const [hint, setHint] = useState(() => {
    try {
      return localStorage.getItem("prefill-tasks-board-hint") !== "0";
    } catch {
      return true;
    }
  });
  const dismissHint = () => {
    setHint(false);
    try {
      localStorage.setItem("prefill-tasks-board-hint", "0");
    } catch {
      /* private mode */
    }
  };
  const measureNav = () => {
    const el = scroller.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setNav((n) => (n.left === left && n.right === right ? n : { left, right }));
  };
  useEffect(() => {
    measureNav();
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(measureNav);
    ro.observe(el);
    addEventListener("resize", measureNav);
    return () => {
      ro.disconnect();
      removeEventListener("resize", measureNav);
    };
  }, [columnCount]);
  const scrollBy = (dir: -1 | 1) => {
    const el = scroller.current;
    if (!el) return;
    const first = el.children[0];
    const second = el.children[1];
    if (!first || !second) return;
    const step = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  };

  return { scroller, nav, hint, dismissHint, measureNav, scrollBy };
}
