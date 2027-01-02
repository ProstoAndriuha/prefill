import { useEffect } from "react";

import { type IconName } from "../icons";

import { isCanvas, isPdfPage } from "../notes/page";

import { focusedLeaf } from "../notes/workspace";
import { THEMES, setTheme } from "../theme";

import { modKey } from "../platform";
import { handOffTo } from "../cross";

import { type Command } from "./Palette";

import type { ShellProps } from "./useShellWorkspace";
import type { useShellWorkspace } from "./useShellWorkspace";
import type { useShellNavigation } from "./useShellNavigation";
import type { useShellFiles } from "./useShellFiles";

export function useShellCommands(previous: ShellProps
  & ReturnType<typeof useShellWorkspace>
  & ReturnType<typeof useShellNavigation>
  & ReturnType<typeof useShellFiles>) {
  const {
    ws,
    dispatch,
    sidebar,
    setSidebar,
    setPalette,
    setSettingsOpen,
    setPaletteNew,
    focus,
    setFocus,
    capture,
    importInput,
    g0,
    page,
    newPage,
    newCanvas,
    toggleSidebar,
    logout,
    exportPage,
    convertPage,
    exportAll,
    downloadFiles,
    removeActive,
    focusSidebar,
    openCapture,
    focusEditor,
  } = previous;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || e.defaultPrevented) return;
      if (e.code === "KeyK" && e.target instanceof HTMLElement && e.target.isContentEditable) return;
      const g = focusedLeaf(ws);
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape" && focus && !document.querySelector("dialog[open]") && !capture) {
        e.preventDefault();
        setFocus(false);
        return;
      }
      if (mod && !e.altKey && (e.code === "KeyK" || (e.shiftKey && e.code === "KeyP"))) {
        e.preventDefault();
        setPalette((p) => !p);
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyC" && !mod) {
        e.preventDefault();
        openCapture();
        return;
      }
      if (e.altKey && e.shiftKey && e.code === "KeyF" && !mod && g.active) {
        e.preventDefault();
        setFocus((f) => !f);
        return;
      }
      if (e.key === "F6") {
        // F6 walks the regions: sidebar, editor, status bar
        e.preventDefault();
        const regions = [...document.querySelectorAll<HTMLElement>('aside, section[aria-label^="Editor group"], footer')].filter(
          (r) => r.offsetParent !== null,
        );
        const i = regions.findIndex((r) => r.contains(document.activeElement));
        const next = regions[(i + (e.shiftKey ? -1 : 1) + regions.length) % regions.length];
        const target = next?.matches("aside")
          ? next.querySelector<HTMLElement>('[role="treeitem"], button')
          : next?.matches("footer")
            ? next.querySelector<HTMLElement>("button")
            : next?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
        target?.focus();
        return;
      }
      if (mod && !e.altKey && e.code === "Backslash") {
        if (!g.active) return;
        e.preventDefault();
        dispatch({ type: "split", group: g.id, edge: e.shiftKey ? "bottom" : "right", id: crypto.randomUUID() });
        return;
      }
      if (!e.altKey || mod) return;
      const digit = /^Digit([1-9])$/.exec(e.code);
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (digit) run(() => dispatch({ type: "nth", n: Number(digit[1]) - 1 }));
      else if (e.code === "KeyW" && g.active) run(() => dispatch({ type: "close", group: g.id, page: g.active! }));
      else if (e.code === "KeyT" && e.shiftKey) run(() => dispatch({ type: "reopen" }));
      else if (e.code === "KeyP" && g.active) run(() => dispatch({ type: "pin", group: g.id, page: g.active!, pinned: !g.pinned.includes(g.active!) }));
      else if (e.code === "KeyN") run(newPage);
      else if (e.code === "KeyD") run(newCanvas);
      else if (e.code === "KeyB") run(() => setSidebar((s) => ({ ...s, open: !s.open })));
      else if (e.code === "KeyE") run(focusEditor);
      else if (e.code === "KeyF") run(focusSidebar);
      else if (e.code === "BracketLeft") run(() => dispatch({ type: "cycle", delta: -1 }));
      else if (e.code === "BracketRight") run(() => dispatch({ type: "cycle", delta: 1 }));
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const openSettings = () => setSettingsOpen(true);

  const commands: Command[] = [
    { id: "capture", label: "Quick capture", icon: "edit" as IconName, hint: "Alt Shift C", run: openCapture },
    { id: "go-tasks", label: "Add a task in Tasks", icon: "check" as IconName, run: () => void handOffTo("tasks") },
    { id: "go-journal", label: "Write today's journal", icon: "edit", run: () => void handOffTo("journal") },
    { id: "go-drive", label: "Open Drive", icon: "folder", run: () => void handOffTo("drive") },
    ...(page ? [{ id: "focus", label: focus ? "Exit focus mode" : "Focus mode (distraction-free)", icon: "sidebar" as IconName, hint: "Alt Shift F", run: () => setFocus((f) => !f) }] : []),
    { id: "new-page", label: "New page", icon: "file-plus", hint: "Alt N", run: newPage },
    { id: "new-drawing", label: "New drawing", icon: "canvas", hint: "Alt D", run: newCanvas },
    {
      id: "new-folder",
      label: "New folder",
      icon: "folder-plus",
      run: () => {
        setSidebar((s) => ({ ...s, open: true }));
        setPaletteNew((n) => n + 1);
      },
    },
    { id: "focus-sidebar", label: "Focus the sidebar", icon: "sidebar", hint: "Alt F", run: focusSidebar },
    { id: "focus-editor", label: "Focus the editor", icon: "file", hint: "Alt E", run: focusEditor },
    { id: "sidebar", label: sidebar.open ? "Hide the sidebar" : "Show the sidebar", icon: "sidebar", hint: "Alt B", run: toggleSidebar },
    ...(g0.active
      ? [
          {
            id: "close",
            label: "Close this tab",
            icon: "x" as IconName,
            hint: "Alt W",
            run: () => dispatch({ type: "close", group: g0.id, page: g0.active! }),
          },
          {
            id: "pin",
            label: g0.pinned.includes(g0.active) ? "Unpin this tab" : "Pin this tab",
            icon: "pin" as IconName,
            hint: "Alt P",
            run: () => dispatch({ type: "pin", group: g0.id, page: g0.active!, pinned: !g0.pinned.includes(g0.active!) }),
          },
          {
            id: "split-r",
            label: "Split right",
            icon: "split-right" as IconName,
            hint: `${modKey} \\`,
            run: () => dispatch({ type: "split", group: g0.id, edge: "right", id: crypto.randomUUID() }),
          },
          {
            id: "split-d",
            label: "Split down",
            icon: "split-down" as IconName,
            hint: `${modKey} ⇧ \\`,
            run: () => dispatch({ type: "split", group: g0.id, edge: "bottom", id: crypto.randomUUID() }),
          },
        ]
      : []),
    { id: "reopen", label: "Reopen closed tab", icon: "undo" as IconName, hint: "Alt Shift T", run: () => dispatch({ type: "reopen" }) },
    { id: "next", label: "Next tab", icon: "chevron-right", hint: "Alt ]", run: () => dispatch({ type: "cycle", delta: 1 }) },
    { id: "prev", label: "Previous tab", icon: "chevron-right" as IconName, hint: "Alt [", run: () => dispatch({ type: "cycle", delta: -1 }) },
    ...(page
      ? [
          ...(!isCanvas(page.data)&&!isPdfPage(page.data)?[{
            id:"to-doc",label:"Make a document",icon:"file" as IconName,
            run:()=>{void (async()=>{
              const {write}=await import("../suite/storage")
              const id=crypto.randomUUID()
              const links=[...page.data.body.matchAll(/::file\[([0-9a-f-]{36})(?: link)?\]/gi)].map(m=>m[1])
              const body=page.data.body.replace(/::file\[([0-9a-f-]{36})(?: link)?\]/gi,"")+"\n\n[Original note]("+location.origin+"/notes/#"+page.id+")"
              await write({source:"drive",id,version:0,data:{type:"docs",name:page.data.title||"Untitled",body,links:[...new Set(links)],created:Date.now()}})
              const { handOffTo } = await import("../cross");
              await handOffTo("docs", "/docs/#" + id);
            })().catch(()=>alert("Could not make a document. Check storage and try again."))}
          }]:[]),
          { id: "export", label: "Export this page", icon: "download" as IconName, run: () => exportPage(page) },
          { id: "delete", label: "Move this page to trash", icon: "trash" as IconName, run: () => void removeActive() },
        ]
      : []),
    ...(page && !isPdfPage(page.data)
      ? [
          {
            id: "convert",
            label: isCanvas(page.data) ? "Make a text page from this drawing (copy)" : "Make a drawing from this page (copy)",
            icon: (isCanvas(page.data) ? "file" : "canvas") as IconName,
            run: () => convertPage(page),
          },
        ]
      : []),
    { id: "import", label: "Import PDFs and markdown files…", icon: "archive", run: () => importInput.current?.click() },
    { id: "export-all", label: "Export everything as markdown", icon: "download", run: exportAll },
    { id: "download-files", label: "Download all files", icon: "download", run: () => void downloadFiles() },
    ...THEMES.map((t) => ({ id: `theme-${t.id}`, label: `Theme: ${t.label}`, icon: "palette" as IconName, run: () => setTheme(t.id) })),
    { id: "settings", label: "Account & settings", icon: "settings", run: openSettings },
    { id: "logout", label: "Log out", icon: "logout" as IconName, run: logout },
  ];

  return {
    openSettings,
    commands,
  };
}
