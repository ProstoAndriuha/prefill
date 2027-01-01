import { beginThemeChange } from "../../../../prefill-web/src/shared/motion.ts";
import { useSyncExternalStore } from "react";
import { APP_ID } from "./base";

/** The look of the app. Colours live in CSS variables (see styles.css), so a theme is one attribute. */
export const THEMES = [
  { id: "auto", label: "Auto" },
  { id: "paper", label: "Paper" },
  { id: "sepia", label: "Sepia" },
  { id: "latte", label: "Catppuccin Latte" },
  { id: "dark", label: "Dark" },
  { id: "nord", label: "Nord" },
  { id: "terminal", label: "Terminal" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

/** Each product has a restrained accent colour; people who prefer plain ink can switch to monochrome. */
export const PRODUCT_ACCENTS: Record<string, { hex: string; label: string }> = {
  notes: { hex: "#E6BE58", label: "Notes yellow" },
  journal: { hex: "#E89570", label: "Journal coral" },
  tasks: { hex: "#69BE89", label: "Tasks green" },
  drive: { hex: "#72A8E8", label: "Drive blue" },
  docs: { hex: "#A48BEA", label: "Docs violet" },
  books: { hex: "#DE8C9F", label: "Books rose" },
  sheets: { hex: "#4DC5B1", label: "Sheets teal" },
  code: { hex: "#56C2FF", label: "Code blue" },
};

export type AccentMode = "product" | "mono";
export const ACCENTS: { id: AccentMode; label: string }[] = [
  { id: "product", label: "Product colours" },
  { id: "mono", label: "Monochrome" },
];

// All six apps share one origin. Resolve conflicting old preferences identically
// regardless of which app opens first.
const KEY = "prefill-theme";
const ACCENT_KEY = "prefill-accent";
const legacyKeys = ["prefill-notes-theme", "prefill-journal-theme", "prefill-tasks-theme"];
let sessionTheme: ThemeId | undefined;
let sessionAccent: AccentMode | undefined;
const dark = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
const listeners = new Set<() => void>();

export function getTheme(): ThemeId {
  if (sessionTheme) return sessionTheme;
  try {
    for (const key of [KEY, ...legacyKeys]) {
      const saved = localStorage.getItem(key);
      const theme = THEMES.find((t) => t.id === saved);
      if (theme) return theme.id;
    }
  } catch {
    /* storage blocked: fall through to auto */
  }
  return "auto";
}

export function getAccent(): AccentMode {
  if (sessionAccent) return sessionAccent;
  try {
    return localStorage.getItem(ACCENT_KEY) === "mono" ? "mono" : "product";
  } catch {
    return "product";
  }
}

/** "auto" follows the system, so it resolves to one of the real themes. */
function resolve(id: ThemeId): Exclude<ThemeId, "auto"> {
  return id === "auto" ? (dark?.matches ? "dark" : "paper") : id;
}

export function applyAccent(mode: AccentMode = getAccent()) {
  const root = document.documentElement;
  if (root.dataset.product !== APP_ID) root.dataset.product = APP_ID;
  if (mode === "mono") {
    if (root.dataset.accent !== "mono") root.dataset.accent = "mono";
  } else if (root.dataset.accent) {
    delete root.dataset.accent;
  }
}

export function applyTheme(id: ThemeId = getTheme()) {
  const root = document.documentElement;
  const resolved = resolve(id);
  if (root.dataset.theme !== resolved) root.dataset.theme = resolved;
  applyAccent();
  // the browser's own chrome (mobile address bar) follows along
  const paper = getComputedStyle(root).getPropertyValue("--color-paper").trim();
  if (paper) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", paper);
}

export function setTheme(id: ThemeId) {
  beginThemeChange();
  try {
    localStorage.setItem(KEY, id);
    sessionTheme = undefined;
  } catch {
    sessionTheme = id;
  }
  applyTheme(id);
  listeners.forEach((l) => l());
}

export function setAccent(mode: AccentMode) {
  try {
    localStorage.setItem(ACCENT_KEY, mode);
    sessionAccent = undefined;
  } catch {
    sessionAccent = mode;
  }
  applyAccent(mode);
  listeners.forEach((l) => l());
}

function refreshTheme() {
  applyTheme();
  listeners.forEach((l) => l());
}

window.addEventListener("storage", (event) => {
  if (event.key !== null && event.key !== KEY && event.key !== ACCENT_KEY && !legacyKeys.includes(event.key)) return;
  if (event.key === KEY || event.key === null) sessionTheme = undefined;
  if (event.key === ACCENT_KEY || event.key === null) sessionAccent = undefined;
  refreshTheme();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) refreshTheme();
});

dark?.addEventListener("change", () => {
  if (getTheme() === "auto") applyTheme("auto");
});

export function useTheme(): ThemeId {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getTheme,
    () => "auto",
  );
}

export function useAccent(): AccentMode {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getAccent,
    () => "product",
  );
}
