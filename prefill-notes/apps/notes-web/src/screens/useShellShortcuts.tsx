import { useEffect, useRef } from "react";

import { type IconName } from "../icons";

import { isCanvas, isPdfPage, wordsIn } from "../notes/page";

import { pathOf } from "../notes/tree";

import { SAVE_LABEL } from "./shell-tools";
import type { ShellProps } from "./useShellWorkspace";
import type { useShellWorkspace } from "./useShellWorkspace";
import type { useShellNavigation } from "./useShellNavigation";
import type { useShellFiles } from "./useShellFiles";
import type { useShellCommands } from "./useShellCommands";

export function useShellShortcuts(previous: ShellProps
  & ReturnType<typeof useShellWorkspace>
  & ReturnType<typeof useShellNavigation>
  & ReturnType<typeof useShellFiles>
  & ReturnType<typeof useShellCommands>) {
  const {
    notes,
    phone,
    phoneView,
    showPage,
    showList,
    pagesById,
    activeId,
    open,
    newPage,
    newCanvas,
    page,
    exportPage,
    convertPage,
    removeActive,
  } = previous;
  const lastActive = useRef(activeId);
  const wasCompact = useRef(phone);
  useEffect(() => {
    // Keep the open editor visible when a split layout becomes a single pane.
    if (activeId && (activeId !== lastActive.current || !wasCompact.current)) showPage();
    wasCompact.current = phone;
    lastActive.current = activeId;
  }, [activeId, phone]); // eslint-disable-line react-hooks/exhaustive-deps

  // on a phone, a page that closes (or is deleted elsewhere) leaves the list in view
  useEffect(() => {
    if (phone && phoneView === "page" && !activeId) showList();
  }, [phone, phoneView, activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // the installed app's shortcuts: /?new=page and /?new=drawing
  const shortcutDone = useRef(false);
  useEffect(() => {
    if (shortcutDone.current || notes.status !== "ready") return;
    shortcutDone.current = true;
    const want = new URLSearchParams(location.search).get("new");
    const linked = location.hash.slice(1);
    if (linked && pagesById.has(linked)) open(linked);
    if (!want) return;
    history.replaceState(history.state, "", location.pathname);
    if (want === "page") newPage();
    else if (want === "drawing") newCanvas();
  }, [notes.status]);

  const where = page ? pathOf(notes.notebooks, page.data.notebook).map((f) => f.data.name) : [];
  const saving = notes.save.kind === "saving" || notes.save.kind === "waiting";
  const saveText =
    notes.save.kind === "error"
      ? notes.save.message
      : notes.save.kind === "waiting"
        ? `Waiting to save ${notes.save.pending} ${notes.save.pending === 1 ? "item" : "items"}…`
        : SAVE_LABEL[notes.save.kind];
  const words = page ? wordsIn(page.data) : null;
  const pageActions = page && [
    {
      label: isCanvas(page.data) ? "Export drawing as SVG" : isPdfPage(page.data) ? "Export highlights as markdown" : "Export page as markdown",
      icon: "download" as IconName,
      onSelect: () => exportPage(page),
    },
    { label: "Make a drawing from this page (copy)", icon: "canvas" as IconName, disabled: isPdfPage(page.data), onSelect: () => convertPage(page) },
    "sep" as const,
    { label: "Move to trash", icon: "trash" as IconName, hint: "Del", onSelect: () => void removeActive() },
  ];

  return {
    where,
    saving,
    saveText,
    words,
    pageActions,

  };
}
