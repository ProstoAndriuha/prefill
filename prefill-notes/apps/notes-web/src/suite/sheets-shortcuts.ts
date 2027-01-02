export interface ShortcutEntry {
  id: string;
  label: string;
  keys: string[];
  category: "Formatting" | "Number formats" | "Editing & fill" | "Navigation & selection" | "Tables, links & view";
}

export function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
}

export function shortcutCatalog(mac = isMacPlatform()): ShortcutEntry[] {
  const M = mac ? "⌘" : "Ctrl";
  const S = mac ? "⇧" : "Shift";
  const A = mac ? "⌥" : "Alt";

  return [
    // Formatting (Google Docs + Google Sheets standard)
    { id: "bold", label: "Bold", keys: [M, "B"], category: "Formatting" },
    { id: "italic", label: "Italic", keys: [M, "I"], category: "Formatting" },
    { id: "underline", label: "Underline", keys: [M, "U"], category: "Formatting" },
    { id: "strikethrough", label: "Strikethrough", keys: [M, S, "X"], category: "Formatting" },
    { id: "align-left", label: "Align left", keys: [M, S, "L"], category: "Formatting" },
    { id: "align-center", label: "Align center", keys: [M, S, "E"], category: "Formatting" },
    { id: "align-right", label: "Align right", keys: [M, S, "R"], category: "Formatting" },
    { id: "font-inc", label: "Increase font size", keys: [M, S, "."], category: "Formatting" },
    { id: "font-dec", label: "Decrease font size", keys: [M, S, ","], category: "Formatting" },
    { id: "clear-fmt", label: "Clear formatting", keys: [M, "\\"], category: "Formatting" },

    // Number formats (Google Sheets standard)
    { id: "fmt-number", label: "Format as decimal (1,000.00)", keys: [M, S, "1"], category: "Number formats" },
    { id: "fmt-time", label: "Format as time", keys: [M, S, "2"], category: "Number formats" },
    { id: "fmt-date", label: "Format as date", keys: [M, S, "3"], category: "Number formats" },
    { id: "fmt-currency", label: "Format as currency", keys: [M, S, "4"], category: "Number formats" },
    { id: "fmt-percent", label: "Format as percent", keys: [M, S, "5"], category: "Number formats" },
    { id: "fmt-sci", label: "Format as scientific", keys: [M, S, "6"], category: "Number formats" },

    // Editing & fill
    { id: "undo", label: "Undo", keys: [M, "Z"], category: "Editing & fill" },
    { id: "redo", label: "Redo", keys: [M, S, "Z"], category: "Editing & fill" },
    { id: "fill-down", label: "Fill down", keys: [M, "D"], category: "Editing & fill" },
    { id: "fill-right", label: "Fill right", keys: [M, "R"], category: "Editing & fill" },
    { id: "paste-values", label: "Paste values only", keys: [M, S, "V"], category: "Editing & fill" },
    { id: "insert-date", label: "Insert today's date", keys: [M, ";"], category: "Editing & fill" },
    { id: "insert-time", label: "Insert current time", keys: [M, S, ";"], category: "Editing & fill" },
    { id: "edit-cell", label: "Edit active cell", keys: ["F2"], category: "Editing & fill" },
    { id: "clear-cells", label: "Clear selected cells", keys: ["Backspace / Del"], category: "Editing & fill" },

    // Navigation & selection
    { id: "select-all", label: "Select region / whole sheet", keys: [M, "A"], category: "Navigation & selection" },
    { id: "jump-edge", label: "Jump to edge of data", keys: [M, "Arrows"], category: "Navigation & selection" },
    { id: "select-edge", label: "Select to edge of data", keys: [M, S, "Arrows"], category: "Navigation & selection" },
    { id: "select-row", label: "Select entire row", keys: [S, "Space"], category: "Navigation & selection" },
    { id: "select-col", label: "Select entire column", keys: [M, "Space"], category: "Navigation & selection" },
    { id: "move-up", label: "Move up one cell", keys: [S, "Enter"], category: "Navigation & selection" },
    { id: "goto", label: "Go to cell or range", keys: [M, "G"], category: "Navigation & selection" },
    { id: "switch-sheet", label: "Previous / next sheet", keys: [A, "↑ / ↓"], category: "Navigation & selection" },

    // Tables, links & view
    { id: "table", label: "Insert / Convert to Table", keys: [M, S, "T"], category: "Tables, links & view" },
    { id: "link", label: "Insert / edit link", keys: [M, "K"], category: "Tables, links & view" },
    { id: "insert-row", label: "Insert row above", keys: [M, A, "="], category: "Tables, links & view" },
    { id: "delete-row", label: "Delete selected row(s)", keys: [M, A, "-"], category: "Tables, links & view" },
    { id: "hide-row", label: "Hide selected row(s)", keys: [M, A, "9"], category: "Tables, links & view" },
    { id: "hide-col", label: "Hide selected column(s)", keys: [M, A, "0"], category: "Tables, links & view" },
    { id: "context-menu", label: "Open cell context menu", keys: [S, "F10"], category: "Tables, links & view" },
    { id: "find", label: "Find in sheet", keys: [M, "F"], category: "Tables, links & view" },
    { id: "replace", label: "Find & replace", keys: [M, "H"], category: "Tables, links & view" },
    { id: "shortcuts", label: "Keyboard shortcuts", keys: [M, "/"], category: "Tables, links & view" },
  ];
}

export type SheetShortcutAction =
  | "find"
  | "replace"
  | "goto"
  | "shortcuts"
  | "link"
  | "table"
  | "bold"
  | "italic"
  | "underline"
  | "strikethrough"
  | "clear-formatting"
  | "align-left"
  | "align-center"
  | "align-right"
  | "font-inc"
  | "font-dec"
  | "fmt-number"
  | "fmt-time"
  | "fmt-date"
  | "fmt-currency"
  | "fmt-percent"
  | "fmt-sci"
  | "fill-down"
  | "fill-right"
  | "paste-values"
  | "insert-date"
  | "insert-time"
  | "select-all"
  | "undo"
  | "redo"
  | "select-edge-up"
  | "select-edge-down"
  | "select-edge-left"
  | "select-edge-right"
  | "move-up"
  | "insert-row"
  | "delete-row"
  | "hide-row"
  | "hide-col"
  | "unhide-row"
  | "unhide-col";

/**
 * Pure shortcut matcher for spreadsheet grid mode (when not typing inside a text input / cell editor).
 * Returns the semantic action name or null if the key event should pass through.
 */
export function matchSheetShortcut(e: {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): SheetShortcutAction | null {
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  const code = e.code ?? "";

  // Shift+Enter moves up when not editing
  if (!mod && !e.altKey && e.shiftKey && e.key === "Enter") {
    return "move-up";
  }

  // Alt+Shift+5 -> Strikethrough (Google Sheets / Docs classic)
  if (!mod && e.altKey && e.shiftKey && (k === "5" || code === "Digit5")) {
    return "strikethrough";
  }

  if (!mod) return null;

  // Cmd/Ctrl + Alt + Shift + 9 / 0 -> Unhide rows / columns
  if (e.altKey && e.shiftKey) {
    if (code === "Digit9" || e.key === "(") return "unhide-row";
    if (code === "Digit0" || e.key === ")") return "unhide-col";
    return null;
  }

  // Cmd/Ctrl + Alt + ... -> Row / Column structure (Google Sheets standard)
  if (e.altKey && !e.shiftKey) {
    if (code === "Equal" || e.key === "=" || e.key === "+") return "insert-row";
    if (code === "Minus" || e.key === "-") return "delete-row";
    if (code === "Digit9" || e.key === "9") return "hide-row";
    if (code === "Digit0" || e.key === "0") return "hide-col";
    return null;
  }

  // Cmd/Ctrl + Shift + Arrow -> Select to edge of data
  if (e.shiftKey && !e.altKey) {
    if (e.key === "ArrowUp") return "select-edge-up";
    if (e.key === "ArrowDown") return "select-edge-down";
    if (e.key === "ArrowLeft") return "select-edge-left";
    if (e.key === "ArrowRight") return "select-edge-right";
  }

  // Cmd/Ctrl + Shift + ...
  if (e.shiftKey && !e.altKey) {
    if (k === "v") return "paste-values";
    if (k === "z") return "redo";
    if (k === "x") return "strikethrough";
    if (k === "l") return "align-left";
    if (k === "e") return "align-center";
    if (k === "r") return "align-right";
    if (k === "t") return "table";
    if (e.key === "." || e.key === ">" || code === "Period") return "font-inc";
    if (e.key === "," || e.key === "<" || code === "Comma") return "font-dec";
    if (e.key === ";" || e.key === ":" || code === "Semicolon") return "insert-time";
    if (code === "Digit1" || e.key === "!") return "fmt-number";
    if (code === "Digit2" || e.key === "@") return "fmt-time";
    if (code === "Digit3" || e.key === "#") return "fmt-date";
    if (code === "Digit4" || e.key === "$") return "fmt-currency";
    if (code === "Digit5" || e.key === "%") return "fmt-percent";
    if (code === "Digit6" || e.key === "^") return "fmt-sci";
    return null;
  }

  // Cmd/Ctrl + (no Shift, no Alt)
  if (!e.shiftKey && !e.altKey) {
    if (k === "f") return "find";
    if (k === "h") return "replace";
    if (k === "g") return "goto";
    if (k === "/" || code === "Slash") return "shortcuts";
    if (k === "k") return "link";
    if (k === "b") return "bold";
    if (k === "i") return "italic";
    if (k === "u") return "underline";
    if (k === "\\" || code === "Backslash") return "clear-formatting";
    if (k === "d") return "fill-down";
    if (k === "r") return "fill-right";
    if (k === "a") return "select-all";
    if (k === "z") return "undo";
    if (k === "y") return "redo";
    if (e.key === ";" || code === "Semicolon") return "insert-date";
  }

  return null;
}
