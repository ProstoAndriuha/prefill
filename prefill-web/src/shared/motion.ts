const modes = ["system", "full", "subtle", "reduced"] as const;
export type Motion = typeof modes[number];
const key = "prefill.motion";
const system = typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;
const subscribers = new Set<() => void>();
let preference: Motion = "system";

function parse(value: string | null): Motion {
  return modes.find(mode => mode === value) ?? "system";
}

function apply() {
  document.documentElement.dataset.motion = preference === "system"
    ? (system?.matches ? "reduced" : "full") : preference;
  subscribers.forEach(update => update());
}

export function setMotion(value: Motion) {
  preference = value;
  try { localStorage.setItem(key, value); } catch { /* Session only. */ }
  apply();
}

export const getMotion = () => preference;
export function subscribeMotion(update: () => void) {
  subscribers.add(update);
  return () => { subscribers.delete(update); };
}

if (typeof window !== "undefined") {
  try { preference = parse(localStorage.getItem(key)); } catch { /* Storage disabled. */ }
  apply();
  system?.addEventListener?.("change", apply);
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) {
      preference = parse(event.newValue);
      apply();
    }
  });
}

// Respect a previous Journal opt-out until the user chooses a suite preference.
export function adoptJournalMotion(enabled: unknown) {
  if (enabled !== false || preference !== "system") return;
  try { if (localStorage.getItem(key) !== null) return; } catch { /* Session only. */ }
  setMotion("reduced");
}

let themeTimer: number | undefined;
export function beginThemeChange() {
  const root = document.documentElement;
  if (root.dataset.motion === "reduced") return;
  root.classList.add("prefill-theme-changing");
  window.clearTimeout(themeTimer);
  themeTimer = window.setTimeout(() => root.classList.remove("prefill-theme-changing"), 240);
}
