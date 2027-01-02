import { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { labels, type Destination } from "./WorkspaceLauncher";
import "./workspace.css";
import { Props, Tab, fresh, restore } from "./workspace-tools";
export function useWorkspaceController(p: Props) {

  const key = "code.workspace.v1." + p.threadId;
  const [layout, set] = useState(() => restore(key));
  const { tabs, active, dock, recent } = layout;
  const [section, sectionTo] = useState<"review" | "findings" | "checks">("review");
  const [height, resize] = useState(240);
  const [waking, wake] = useState(false);
  const [error, report] = useState("");
  const [opened, markOpened] = useState(p.visible);
  useEffect(() => {
    if (p.visible) markOpened(true);
  }, [p.visible]);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(layout));
    } catch {
      /* Storage disabled */
    }
  }, [key, layout]);
  useEffect(() => {
    if (p.visible)
      strip.current
        ?.querySelector("[aria-selected=true]")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, p.visible]);
  const update = useCallback(
    (id: string, patch: Partial<Tab>) =>
      set((s) => {
        const tab = s.tabs.find((t) => t.id === id);
        if (!tab || Object.entries(patch).every(([k, v]) => tab[k as keyof Tab] === v)) return s;
        return { ...s, tabs: s.tabs.map((t) => (t === tab ? { ...t, ...patch } : t)) };
      }),
    [],
  );
  function open(to: Destination, split = false, reuse = false) {
    if (to.kind === "terminal" && !reuse && tabs.filter((t) => t.kind === "terminal").length >= 8) {
      report("Close a terminal before opening another. This workspace supports eight sessions.");
      return;
    }
    report("");
    let kind = to.kind;
    if (kind === "review" || kind === "findings" || kind === "checks") {
      sectionTo(kind);
      kind = "review";
    }
    const id = crypto.randomUUID();
    set((s) => {
      const existing = s.tabs.find(
        (t) =>
          t.kind === kind &&
          (reuse || kind === "review" || kind === "files" || (kind === "file" && t.path === to.path)),
      );
      const next = existing?.id || id;
      const list = s.tabs.filter((t) => t === existing || split || t.id !== s.active || t.kind !== "new");
      let title: string | undefined;
      if (kind === "terminal") {
        let number = 1;
        while (
          list.some(
            (t) =>
              t.kind === "terminal" &&
              (t.title || "Terminal") === (number === 1 ? "Terminal" : "Terminal " + number),
          )
        )
          number++;
        title = number === 1 ? "Terminal" : "Terminal " + number;
      }
      const tabs = existing
        ? list.map((t) => (t === existing && to.line ? { ...t, line: to.line } : t))
        : [...list, { ...to, kind, id, title }];
      return {
    tabs, active: split ? s.active : next,
    dock: split ? next : s.dock === next ? undefined : s.dock,
    recent:
          kind === "file" && to.path
            ? [to.path, ...s.recent.filter((x) => x !== to.path)].slice(0, 5)
            : s.recent,
  };
    });
  }
  useImperativeHandle(p.ref, () => ({
    open: (kind) => {
      if (kind === "new")
        requestAnimationFrame(() =>
          strip.current?.closest(".ws")?.querySelector<HTMLInputElement>(".ws-search input")?.select(),
        );
      open({ kind }, false, kind === "browser" || kind === "new");
    },
  }));
  function select(id: string) {
    set((s) => ({ ...s, active: id, dock: s.dock === id ? undefined : s.dock }));
  }
  function close(t: Tab) {
    report("");
    if (t.dirty && !window.confirm("Discard unsaved edits to " + t.path + "?")) return;
    if (t.dirty && t.path) void import("./FilesPanel").then((m) => m.discardDraft(p.threadId, t.path!));
    if (t.kind === "terminal")
      void import("./TerminalPanel")
        .then((m) => m.closeTerminal(p.threadId, t.id))
        .catch(() => report("Could not end the terminal session."));
    if (tabs.length === 1) {
      set({ ...fresh(), recent });
      p.onClose();
      return;
    }
    const list = tabs.filter((x) => x !== t);
    const next = active === t.id ? list[Math.min(tabs.indexOf(t), list.length - 1)].id : active;
    set({ ...layout, tabs: list, active: next, dock: dock === t.id || dock === next ? undefined : dock });
  }
  function file(path: string, line?: number) {
    open({ kind: "file", path, line });
  }
  const title = (t: Tab) => t.title || (t.kind === "file" ? t.path?.split("/").pop() : labels[t.kind]);
  const current = tabs.find((t) => t.id === active)!;


 return {
    p, key, layout, set, tabs, active, dock, recent, section, sectionTo, height, resize, waking,
    wake, error, report, opened, markOpened, strip, update, open, select, close, file, title,
    current,
  };
}
