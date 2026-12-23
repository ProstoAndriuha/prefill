import type { ReactNode } from "react";
import { Icon, type IconName } from "../icons";

// Line icons used by the document and spreadsheet toolbars.
const glyphs: Partial<Record<IconName, ReactNode>> = {
  sidebar: <><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M8 4v12M11 8h3M11 11h3" /></>,
  undo: <><path d="m8 5-4 4 4 4M4 9h7a5 5 0 0 1 5 5" /></>,
  redo: <><path d="m12 5 4 4-4 4m4-4H9a5 5 0 0 0-5 5" /></>,
  bold: <><path d="M6 3.5h5a3.3 3.3 0 0 1 0 6.5H6m0 0h5.5a3.3 3.3 0 0 1 0 6.5H6v-13" strokeWidth="2" /></>,
  italic: <path d="M9 4h6M5 16h6M12 4 8 16" />,
  underline: <><path d="M5 3.5v6a5 5 0 0 0 10 0v-6M4 17h12" /></>,
  link: <><path d="m8 12 4-4m-6.5 6.5a3.5 3.5 0 0 1 0-5L8 7m6.5-1.5a3.5 3.5 0 0 1 0 5L12 13" /></>,
  "list-ul": <><path d="M8 5h9M8 10h9M8 15h9" /><circle cx="3.5" cy="5" r="1" /><circle cx="3.5" cy="10" r="1" /><circle cx="3.5" cy="15" r="1" /></>,
  bullets: <><path d="M8 5h9M8 10h9M8 15h9" /><circle cx="3.5" cy="5" r="1" /><circle cx="3.5" cy="10" r="1" /><circle cx="3.5" cy="15" r="1" /></>,
};

export function EditorGlyph({ name }: { name: IconName }) {
  const glyph = glyphs[name];
  if (!glyph) return <Icon name={name} />;
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {glyph}
    </svg>
  );
}
