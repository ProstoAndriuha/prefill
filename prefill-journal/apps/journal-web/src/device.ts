import { BASE } from "./base";
import { useSyncExternalStore } from "react";

/** Phones get a one-thing-at-a-time layout: the page list, or one page. */
const phoneQuery = typeof matchMedia === "function" ? matchMedia("(width < 60rem)") : null;

export const isPhone = () => !!phoneQuery?.matches;

export function usePhone(): boolean {
  return useSyncExternalStore(
    (cb) => {
      phoneQuery?.addEventListener("change", cb);
      return () => phoneQuery?.removeEventListener("change", cb);
    },
    isPhone,
    () => false,
  );
}

/**
 * One page at a time instead of a spread: phones, and tablets held upright. A tablet turned
 * sideways shows the spread, like a book.
 */
const onePageQuery = typeof matchMedia === "function" ? matchMedia("(max-width: 899px), (orientation: portrait) and (max-width: 1199px)") : null;

export const isOnePage = () => !!onePageQuery?.matches;

export function useOnePage(): boolean {
  return useSyncExternalStore(
    (cb) => {
      onePageQuery?.addEventListener("change", cb);
      return () => onePageQuery?.removeEventListener("change", cb);
    },
    isOnePage,
    () => false,
  );
}

const LONG_PRESS_MS = 480;
const SLOP = 10;

/**
 * Touch and hold opens the same menu a right-click does. Android fires `contextmenu` for a long
 * press, iOS never does, so this sends one after a still press and swallows the tap that follows.
 * Text (the editor, inputs, PDF text) keeps the system's own press-and-hold selection.
 */
export function installLongPress() {
  let timer = 0;
  let start: { x: number; y: number } | null = null;
  let fired = false;
  const cancel = () => {
    clearTimeout(timer);
    timer = 0;
    start = null;
  };

  addEventListener(
    "touchstart",
    (e) => {
      fired = false;
      if (e.touches.length !== 1) return cancel();
      const target = e.target as Element | null;
      if (!target || target.closest('input, textarea, select, [contenteditable="true"], .textLayer, [data-no-longpress]')) return cancel();
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY };
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!start) return;
        fired = true;
        timer = 0;
        target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, button: 2 }));
        navigator.vibrate?.(8);
      }, LONG_PRESS_MS);
    },
    { passive: true, capture: true },
  );
  addEventListener(
    "touchmove",
    (e) => {
      if (!start) return;
      const t = e.touches[0];
      if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > SLOP) cancel();
    },
    { passive: true, capture: true },
  );
  addEventListener(
    "touchend",
    (e) => {
      cancel();
      // the finger lifting after the menu opened is not a tap on what was under it
      if (fired && e.cancelable) e.preventDefault();
    },
    { passive: false, capture: true },
  );
  addEventListener("touchcancel", cancel, { capture: true });
  // Android's own long-press menu event: let it through and don't send a second one
  addEventListener("contextmenu", (e) => e.isTrusted && timer && cancel(), { capture: true });
}

/** Installable and opens offline. Only in a production build: the dev server's modules aren't cacheable. */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE }).catch(() => {
      /* private mode or blocked: the app works the same without it */
    });
  };
  if (document.readyState === "complete") register();
  else addEventListener("load", register, { once: true });
}
