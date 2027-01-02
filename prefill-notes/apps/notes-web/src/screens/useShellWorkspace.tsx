import { type LibraryView } from "./Library";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { Me } from "../api";

import { useContextMenu } from "../ContextMenu";

import { useNotes } from "../notes/store";

import { initialWorkspace, parseWorkspace, reduce } from "../notes/workspace";

import { usePhone } from "../device";

import { LAYOUT_KEY, SIDEBAR_KEY, loadSidebar } from "./shell-tools";
export type ShellProps = {
  me: Me;
  onLogout: () => void;
  /** Open the account screen, optionally scrolled to one part of it. */
  onOpenSecurity: (section?: string) => void;
  onUsage: (bytes: number) => void;
};

export function useShellWorkspace(previous: ShellProps) {
  const {
    me,
    onUsage,
  } = previous;
  const notes = useNotes(onUsage);
  const [ws, dispatch] = useReducer(reduce, undefined, () => {
    try {
      return parseWorkspace(localStorage.getItem(LAYOUT_KEY)) ?? initialWorkspace(crypto.randomUUID());
    } catch {
      return initialWorkspace(crypto.randomUUID());
    }
  });
  const [sidebar, setSidebar] = useState(loadSidebar);
  const [library, setLibrary] = useState<LibraryView | null>(null);
  const [undo, setUndo] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const importDest = useRef("");
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(""), 8000);
    return () => clearTimeout(timer);
  }, [undo]);
  const [palette, setPalette] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteNew, setPaletteNew] = useState(0);
  const [focus, setFocus] = useState(false);
  const [capture, setCapture] = useState(false);
  const [captureText, setCaptureText] = useState("");
  const importInput = useRef<HTMLInputElement>(null);
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const liveWidth = useRef(sidebar.width);

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(ws));
    } catch {
      /* private mode: the layout just isn't kept */
    }
  }, [ws]);
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, JSON.stringify(sidebar));
    } catch {
      /* same */
    }
  }, [sidebar]);
  const cm = useContextMenu();
  // Phones show one thing at a time: the page list, or the open page. The system back gesture
  // goes from a page to the list, so the page view is a history entry of its own.
  const phone = usePhone();
  const [phoneView, setPhoneView] = useState<"list" | "page">("list");
  const showPage = () => {
    if (!phone || phoneView === "page") return;
    history.pushState({ prefillView: "page" }, "");
    setPhoneView("page");
  };
  const showList = () => {
    setFocus(false);
    if (history.state?.prefillView === "page") history.back();
    else setPhoneView("list");
  };
  useEffect(() => {
    const onPop = () => { setFocus(false); setPhoneView("list"); };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const { plan } = me;

  const pagesById = useMemo(() => new Map(notes.pages.map((p) => [p.id, p])), [notes.pages]);
  const pageKey = notes.pages
    .map((p) => p.id)
    .sort()
    .join();

  // pages that were deleted (here or on another device) close their tabs
  useEffect(() => {
    if (notes.status === "ready") dispatch({ type: "prune", exists: new Set(pageKey ? pageKey.split(",") : []) });
  }, [pageKey, notes.status]);

  return {
    notes,
    ws,
    dispatch,
    sidebar,
    setSidebar,
    library,
    setLibrary,
    undo,
    setUndo,
    recent,
    setRecent,
    importDest,
    palette,
    setPalette,
    settingsOpen,
    setSettingsOpen,
    paletteNew,
    setPaletteNew,
    focus,
    setFocus,
    capture,
    setCapture,
    captureText,
    setCaptureText,
    importInput,
    reveal,
    setReveal,
    body,
    liveWidth,
    cm,
    phone,
    phoneView,
    showPage,
    showList,
    plan,
    pagesById,
  };
}
