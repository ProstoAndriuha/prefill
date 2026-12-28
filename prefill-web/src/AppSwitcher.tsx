import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./suite-shell.css";
import "./touch.css";

// A wide phone in landscape still needs the full width for the editor.
const compact = typeof matchMedia === "function"
  ? matchMedia("(width <= 600px), (width < 60rem) and (height <= 500px)")
  : null;

function subscribe(update: () => void) {
  compact?.addEventListener("change", update);
  return () => compact?.removeEventListener("change", update);
}

export function useAppMenu() {
  return useSyncExternalStore(subscribe, () => !!compact?.matches, () => false);
}

export function AppMenuButton() {
  if (!useAppMenu()) return null;
  return (
    <button type="button" className="app-menu-button" aria-label="Switch apps" aria-haspopup="dialog"
      onClick={() => document.querySelector<HTMLDialogElement>("#prefill-apps")?.showModal()}>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
        {[2, 8, 14].map(x => [2, 8, 14].map(y => <rect key={x + "-" + y} x={x} y={y} width="4" height="4" rx="1" />))}
      </svg>
    </button>
  );
}

/** Reuse each product's links so switching keeps its save and session handoff behavior. */
export function AppSwitcher({ children }: { children: ReactNode }) {
  if (!useAppMenu()) return children;
  return createPortal(
    <dialog id="prefill-apps" aria-label="Switch apps"
      onClickCapture={e => {
        const target = e.target as Element;
        if (target === e.currentTarget || target.closest("a, button")) e.currentTarget.close();
      }}>
      <div>
        <header>Prefill apps<button type="button" aria-label="Close app menu">×</button></header>
        {children}
      </div>
    </dialog>, document.body,
  );
}
