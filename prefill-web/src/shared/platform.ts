/** The shortcut modifier and name for this device: ⌘ on Apple devices, Ctrl elsewhere. */
const apple =
  typeof navigator !== "undefined" &&
  (/Mac|iPhone|iPad|iPod/i.test(navigator.platform || "") || /Mac OS X|iPhone|iPad|iPod/i.test(navigator.userAgent || ""));

/** The symbol printed on the keyboard: ⌘ or Ctrl. */
export const modKey = apple ? "⌘" : "Ctrl";
/** How it is written in prose and shortcut lists: Cmd or Ctrl. */
export const modName = apple ? "Cmd" : "Ctrl";
/** Alt/Option written for this device. */
export const altName = apple ? "Option" : "Alt";
