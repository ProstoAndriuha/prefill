export type ReaderShortcutEvent = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

export type ReaderShortcutState = {
  inEditable: boolean;
  tool: string;
  hasGrouped: boolean;
  hasSelection: boolean;
  rtl: boolean;
};

export type ReaderShortcutAction =
  | { type: "close"; preventDefault: false }
  | { type: "lassoMove"; dx: number; dy: number; preventDefault: true }
  | { type: "revealChrome"; preventDefault: false }
  | { type: "find"; preventDefault: true }
  | { type: "history"; redo: boolean; preventDefault: true }
  | { type: "highlight"; withNote: boolean; preventDefault: true }
  | { type: "jump"; target: "start" | "end"; preventDefault: true }
  | { type: "turn"; dir: -1 | 1; preventDefault: true };

export function resolveReaderShortcut(
  e: ReaderShortcutEvent,
  state: ReaderShortcutState,
): ReaderShortcutAction | null {
  if (e.key === "Escape") {
    return { type: "close", preventDefault: false };
  }
  if (state.inEditable) return null;
  if (state.tool === "Lasso" && state.hasGrouped && e.key.startsWith("Arrow")) {
    return {
      type: "lassoMove",
      dx: e.key === "ArrowRight" ? 5 : e.key === "ArrowLeft" ? -5 : 0,
      dy: e.key === "ArrowDown" ? 5 : e.key === "ArrowUp" ? -5 : 0,
      preventDefault: true,
    };
  }
  if (e.key === "Tab") {
    return { type: "revealChrome", preventDefault: false };
  }
  if ((e.metaKey || e.ctrlKey) && e.key === "f") {
    return { type: "find", preventDefault: true };
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
    return { type: "history", redo: e.shiftKey, preventDefault: true };
  }
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  if (state.hasSelection && e.key.toLowerCase() === "n") {
    return { type: "highlight", withNote: true, preventDefault: true };
  }
  if (state.hasSelection && e.key.toLowerCase() === "h") {
    return { type: "highlight", withNote: false, preventDefault: true };
  }
  if (e.key === "Home" || e.key === "End") {
    return { type: "jump", target: e.key === "Home" ? "start" : "end", preventDefault: true };
  }
  if (["ArrowLeft", "ArrowRight", "PageDown", "PageUp"].includes(e.key)) {
    const dir = ((["ArrowLeft", "PageUp"].includes(e.key) ? -1 : 1) *
      (state.rtl && e.key.startsWith("Arrow") ? -1 : 1)) as -1 | 1;
    return { type: "turn", dir, preventDefault: true };
  }
  return null;
}
