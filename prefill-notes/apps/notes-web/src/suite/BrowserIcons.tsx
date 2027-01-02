import type { ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { kindOf } from "./bits";

/** Icons used in the file browser, with a consistent stroke at toolbar sizes. */
export function BrowserIcon({ name }: { name: "search" | "plus" | "list" | "grid" | "star" | "more" | "download" | "rename" | "trash" | "restore" | "delete-forever" }) {
  const paths = {
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></>,
    plus: <path d="M12 4v16M4 12h16" />,
    list: <><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h1M3 12h1M3 18h1" /></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    star: <path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.5 6.3-.9z" />,
    more: <><circle cx="5" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="19" cy="12" r="1" fill="currentColor" /></>,
    download: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14" />,
    rename: <path d="M12 20h9M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />,
    trash: <path d="M4 6h16M9 6V3h6v3M7 6l1 15h8l1-15M10 10v7M14 10v7" />,
    restore: <path d="M4 11a8 8 0 1 1 3 7M4 5v6h6" />,
    "delete-forever": <path d="M4 6h16M9 6V3h6v3M7 6l1 15h8l1-15M10 11l4 4M14 11l-4 4" />,
  };
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export function BrowserNavIcon({ name }: { name: IconName }) {
  const paths: Partial<Record<IconName, ReactNode>> = {
    file: <><path d="M6 3h8l5 5v13H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M14 3v6h5" /></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
    archive: <><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v12h14V8M9 12h6" /></>,
    undo: <><path d="M4 11a8 8 0 1 1 3 7M4 5v6h6" /><path d="M12 7v5l3 2" /></>,
    pin: <><path d="m8 3 8 0-1 7 4 4H5l4-4zM12 14v7" /></>,
    trash: <><path d="M4 6h16M9 6V3h6v3M7 6l1 15h8l1-15M10 10v7M14 10v7" /></>,
    image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8" cy="9" r="1.5" /><path d="m4 17 5-5 3 3 3-4 5 6" /></>,
    disk: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 14h18M16 17h2" /></>,
    copy: <><rect x="8" y="7" width="13" height="14" rx="2" /><path d="M16 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
  };
  const path = paths[name];
  return path ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg> : <Icon name={name} />;
}

export function BrowserFileIcon({ kind }: { kind: ReturnType<typeof kindOf> }) {
  if (kind === "folder") return <svg className="browser-file-icon drive-folder" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><path fill="#e5a823" d="M3 7a3 3 0 0 1 3-3h7l3 4h10a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" /><path fill="#f9c65a" d="M3 12a2 2 0 0 1 2-2h22a2 2 0 0 1 2 2v14a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" /></svg>;
  const color = kind === "docs" ? "#4285e8" : kind === "sheets" || kind === "csv" ? "#21965b" : kind === "pdf" ? "#d64b45" : kind === "image" ? "#7c6ac8" : "#748394";
  return <svg className="browser-file-icon" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
    <path fill={color} d="M7 2h12l8 8v17a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3z" />
    <path fill="#fff" opacity=".42" d="M19 2v6a2 2 0 0 0 2 2h6z" />
    {kind === "sheets" || kind === "csv" ? <path d="M9 14h13v11H9zM9 19h13M15.5 14v11" fill="none" stroke="white" strokeWidth="1.5" /> :
      kind === "image" ? <path d="m8 24 5-6 4 4 3-3 4 5z" fill="white" /> :
      <path d="M9 15h13M9 19h13M9 23h9" fill="none" stroke="white" strokeWidth="1.7" strokeLinecap="round" />}
  </svg>;
}
