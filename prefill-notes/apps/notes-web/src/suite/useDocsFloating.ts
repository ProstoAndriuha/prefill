import { useCallback, useEffect, useLayoutEffect } from "react";
import type { Editor } from "@tiptap/react";
import { clampFloatingPos, measureLinkAnchor, measureActiveTable } from "./docs-ui";
import type { useDocsChrome } from "./useDocsChrome";

export function useDocsFloating(editor: Editor | null, chrome: ReturnType<typeof useDocsChrome>) {
  const {
    outline,
    link,
    setLink,
    linkError,
    setLinkError,
    linkPopDismissed,
    setLinkPopDismissed,
    setLinkPopPos,
    setTableBarPos,
    copiedHref,
    setCopiedHref,
    linkSelection,
    linkWasActive,
    deskRef,
    linkPopRef,
    tableBarRef,
    menu,
    setMenu,
    finding,
    setFinding,
    setPanel,
    focus,
    setFocus,
    pageSetupOpen,
    goalEdit,
  } = chrome;
  const currentLinkHrefForEffects = editor && editor.isActive("link") ? (editor.getAttributes("link").href as string | undefined) : undefined;
  const linkViewVisible = link === null && Boolean(currentLinkHrefForEffects) && !linkPopDismissed && !finding;
  const linkCardVisible = (link !== null || linkViewVisible) && !finding;
  const tableBarVisible = !focus && Boolean(editor?.isActive("table"));

  useEffect(() => {
    setCopiedHref(null);
  }, [currentLinkHrefForEffects]);

  const updateLinkPopPos = useCallback(() => {
    if (!editor || !linkCardVisible) {
      setLinkPopPos(null);
      return;
    }
    const anchorRect = measureLinkAnchor(editor, link !== null ? linkSelection.current : null);
    if (!anchorRect) {
      if (link !== null) {
        const deskRect = deskRef.current?.getBoundingClientRect();
        const fallback = deskRect
          ? new DOMRect(deskRect.left + Math.max(16, (deskRect.width - 360) / 2), deskRect.top + 12, 1, 1)
          : new DOMRect(16, 80, 1, 1);
        const popW = linkPopRef.current?.offsetWidth || 360;
        const popH = linkPopRef.current?.offsetHeight || 48;
        setLinkPopPos(clampFloatingPos(fallback, popW, popH, 4, 8));
      } else {
        setLinkPopPos(null);
      }
      return;
    }
    if (link === null) {
      const deskRect = deskRef.current?.getBoundingClientRect();
      const clipTop = Math.max(0, deskRect?.top ?? 0);
      const clipBottom = Math.min(window.innerHeight, deskRect?.bottom ?? window.innerHeight);
      if (anchorRect.bottom < clipTop + 2 || anchorRect.top > clipBottom - 2 || anchorRect.right < 0 || anchorRect.left > window.innerWidth) {
        setLinkPopPos(null);
        return;
      }
    }
    const popW = linkPopRef.current?.offsetWidth || (link !== null ? 380 : 340);
    const popH = linkPopRef.current?.offsetHeight || (link !== null ? 48 : 42);
    setLinkPopPos(clampFloatingPos(anchorRect, popW, popH, 6, 8));
  }, [editor, link, linkCardVisible]);

  const updateTableBarPos = useCallback(() => {
    if (!editor || !tableBarVisible) {
      setTableBarPos(null);
      return;
    }
    const table = measureActiveTable(editor);
    const deskRect = deskRef.current?.getBoundingClientRect();
    if (!table) {
      setTableBarPos(null);
      return;
    }
    const tableRect = table.getBoundingClientRect();
    const clipTop = Math.max(0, deskRect?.top ?? 0);
    const clipBottom = Math.min(window.innerHeight, deskRect?.bottom ?? window.innerHeight);
    if (tableRect.bottom < clipTop + 8 || tableRect.top > clipBottom - 8) {
      setTableBarPos(null);
      return;
    }
    const maxWidth = Math.max(220, Math.min(window.innerWidth - 16, (deskRect?.width ?? window.innerWidth) - 16));
    const barW = Math.min(tableBarRef.current?.offsetWidth || 640, maxWidth);
    const barH = tableBarRef.current?.offsetHeight || 36;
    const minTop = Math.max(8, clipTop + 8);
    const maxTop = Math.max(minTop, clipBottom - barH - 8);
    const idealTop = tableRect.top - barH - 8;
    const top = Math.max(minTop, Math.min(idealTop, maxTop));
    const centerX = tableRect.left + tableRect.width / 2;
    const left = Math.max(8, Math.min(centerX - barW / 2, window.innerWidth - barW - 8));
    setTableBarPos({ top, left, maxWidth });
  }, [editor, tableBarVisible]);

  useLayoutEffect(() => {
    updateLinkPopPos();
  }, [updateLinkPopPos, currentLinkHrefForEffects, linkError, copiedHref, editor?.state.selection.from, editor?.state.selection.to]);

  useLayoutEffect(() => {
    updateTableBarPos();
  }, [updateTableBarPos, editor?.state.selection.from, editor?.state.selection.to, outline, finding]);

  useEffect(() => {
    if (!linkCardVisible && !tableBarVisible) return;
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (linkCardVisible) updateLinkPopPos();
        if (tableBarVisible) updateTableBarPos();
      });
    };
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [linkCardVisible, tableBarVisible, updateLinkPopPos, updateTableBarPos]);

  // Escape exits Focus mode only when no dialog, link popover/editor, menu, goal edit, or Find bar is open.
  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !document.querySelector("dialog[open]") &&
        link === null &&
        !linkViewVisible &&
        menu === null &&
        !finding &&
        !pageSetupOpen &&
        goalEdit === null
      ) {
        e.preventDefault();
        setFocus(false);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [focus, link, linkViewVisible, menu, finding, pageSetupOpen, goalEdit]);

  // Attach Mod+F / Mod+H / Mod+K at document level when Docs is active.
  useEffect(() => {
    if (!editor) return;
    const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
    const shortcuts = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.isComposing || e.shiftKey) return;
      if (document.querySelector("dialog[open]")) return;
      const key = e.key.toLowerCase();
      // Mod+F anywhere while Docs is active opens Find.
      if (key === "f" && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        setPanel(false);
        setLink(null);
        setLinkError("");
        linkWasActive.current = false;
        setMenu(null);
        chrome.openFind(editor);
        return;
      }
      // Ctrl+H (non-Mac or explicit Ctrl) or Mod+Alt+F opens Find & Replace without clobbering macOS Cmd+H hide window.
      if ((key === "h" && e.ctrlKey && !e.altKey) || (key === "h" && !isMac && !e.altKey) || (key === "f" && e.altKey)) {
        e.preventDefault();
        e.stopPropagation();
        setPanel(false);
        setLink(null);
        setLinkError("");
        linkWasActive.current = false;
        setMenu(null);
        chrome.openFind(editor);
        return;
      }
      // Mod+K inside the editor opens Link editor.
      if (key === "k" && !e.altKey && editor.view.dom.contains(document.activeElement)) {
        e.preventDefault();
        e.stopPropagation();
        linkSelection.current = { from: editor.state.selection.from, to: editor.state.selection.to };
        linkWasActive.current = editor.isActive("link");
        setFinding(false);
        setMenu(null);
        setLinkPopDismissed(false);
        setLinkError("");
        setLink(editor.getAttributes("link").href ?? "");
      }
    };
    document.addEventListener("keydown", shortcuts, true);
    return () => document.removeEventListener("keydown", shortcuts, true);
  }, [editor]);

  // Focus writing hides the site header until you leave it.
  useEffect(() => {
    document.body.classList.toggle("doc-focus", focus);
    return () => document.body.classList.remove("doc-focus");
  }, [focus]);

  // Close any open toolbar menu/popover on an outside click or Escape, returning focus to the editor.
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest(".doc-menu-wrap")) setMenu(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenu(null);
        editor?.commands.focus();
      }
    };
    addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc, true);
    return () => {
      removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc, true);
    };
  }, [menu, editor]);

  // Close the floating link editor on outside click, and close link editor / popover on Escape returning focus to editor.
  useEffect(() => {
    if (link === null && !linkViewVisible) return;
    const off = (e: PointerEvent) => {
      if (link === null) return;
      const target = e.target as Element | null;
      if (target?.closest(".doc-link-pop") || target?.closest("[data-link-trigger]")) return;
      setLink(null);
      setLinkError("");
      linkWasActive.current = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || menu !== null || document.querySelector("dialog[open]") || goalEdit !== null) return;
      e.preventDefault();
      e.stopPropagation();
      if (link !== null) {
        setLink(null);
        setLinkError("");
        linkWasActive.current = false;
      } else {
        setLinkPopDismissed(true);
      }
      editor?.commands.focus();
    };
    if (link !== null) addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc, true);
    return () => {
      if (link !== null) removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc, true);
    };
  }, [link, linkViewVisible, menu, goalEdit, editor]);

  return {
    currentLinkHrefForEffects,
    linkViewVisible,
    linkCardVisible,
    tableBarVisible,
    updateLinkPopPos,
    updateTableBarPos,
  };
}
