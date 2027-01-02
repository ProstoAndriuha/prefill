import { useEffect } from "react";

import { activePage, focusedLeaf } from "../notes/workspace";

import { LAYOUT_KEY } from "./shell-tools";
import type { ShellProps } from "./useShellWorkspace";
import type { useShellWorkspace } from "./useShellWorkspace";

export function useShellNavigation(previous: ShellProps
  & ReturnType<typeof useShellWorkspace>) {
  const {
    onLogout,
    notes,
    ws,
    dispatch,
    setSidebar,
    setRecent,
    setReveal,
    phone,
    phoneView,
    showPage,
    pagesById,
  } = previous;
  const g0 = focusedLeaf(ws);
  const activeId = activePage(ws);
  const page = (activeId && pagesById.get(activeId)) || null;

  useEffect(() => {
    if (activeId && (!phone || phoneView === "page")) setRecent((prev) => [activeId, ...prev.filter((id) => id !== activeId)].slice(0, 25));
  }, [activeId, phoneView, phone]);
  const open = (id: string) => {
    dispatch({ type: "open", page: id });
    showPage();
  };
  const openSide = (id: string) => (phone ? open(id) : dispatch({ type: "openSide", page: id, id: crypto.randomUUID() }));
  const newPage = () => open(notes.createPage(""));
  const newCanvas = () => open(notes.createCanvas("", "Untitled drawing"));
  const toggleSidebar = () => setSidebar((x) => ({ ...x, open: !x.open }));
  const showInSidebar = (id: string) => {
    setSidebar((s) => ({ ...s, open: true }));
    setReveal({ id, n: Date.now() });
  };
  const logout = () => {
    localStorage.removeItem(LAYOUT_KEY); // don't leave which pages were open behind on a shared computer
    onLogout();
  };

  return {
    g0,
    activeId,
    page,
    open,
    openSide,
    newPage,
    newCanvas,
    toggleSidebar,
    showInSidebar,
    logout,
  };
}
