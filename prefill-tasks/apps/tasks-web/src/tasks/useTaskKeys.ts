import { typing } from "./taskAppConstants";
import { useEffect, useRef } from "react";
import { type Priority } from "./types";
import { type View } from "./views";
import type { useTasksState } from "./useTasksState";

type Options = Pick<ReturnType<typeof useTasksState>, "store" | "settings" | "onSettings" | "quick" | "setQuick" | "selected" | "setSelected" | "lastDone" | "open" | "setOpen" | "setDetailFocus" | "picker" | "setPicker" | "extra" | "setExtra" | "palette" | "setPalette" | "help" | "setHelp" | "go" | "toggle" | "removeTask" | "visible" | "defaults">;

export function useTaskKeys({ store, settings, onSettings, quick, setQuick, selected, setSelected, lastDone, open, setOpen, setDetailFocus, picker, setPicker, extra, setExtra, palette, setPalette, help, setHelp, go, toggle, removeTask, visible, defaults }: Options) {
  const pendingG = useRef(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (settings !== null) return; // settings has its own keys
      // Ctrl/Cmd+K and Ctrl/Cmd+, work from anywhere, even while typing.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !quick && !picker) {
        if (e.key.toLowerCase() === "k") return (e.preventDefault(), setPalette((p) => !p));
        if (e.key === ",") return (e.preventDefault(), onSettings());
      }
      if (palette || help) return;
      if (quick || picker || extra || e.defaultPrevented || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const k = e.key.toLowerCase();
      // Preserve native keyboard activation of focused buttons such as Clear search.
      if ((k === "enter" || k === " ") && e.target instanceof HTMLButtonElement) return;
      if (Date.now() - pendingG.current < 1200) {
        pendingG.current = 0;
        const to: Record<string, View> = { i: { kind: "inbox" }, t: { kind: "today" }, u: { kind: "upcoming" }, l: { kind: "logbook" }, c: { kind: "calendar" } };
        if (to[k]) (e.preventDefault(), go(to[k]));
        return;
      }
      const move = (by: number) => {
        if (!visible.length) return;
        const i = selected ? visible.indexOf(selected) : -1;
        const next = visible[Math.max(0, Math.min(visible.length - 1, i < 0 ? (by > 0 ? 0 : visible.length - 1) : i + by))];
        setSelected(next);
        document.querySelector(`[data-task="${next}"]`)?.scrollIntoView({ block: "nearest" });
      };
      switch (k) {
        case "c":
          e.preventDefault();
          setQuick(defaults());
          break;
        case "g":
          pendingG.current = Date.now();
          break;
        case "j":
        case "arrowdown":
          e.preventDefault();
          move(1);
          break;
        case "k":
        case "arrowup":
          e.preventDefault();
          move(-1);
          break;
        case "x":
        case " ":
          if (selected) (e.preventDefault(), toggle(selected));
          break;
        case "z":
          if (lastDone) (e.preventDefault(), toggle(lastDone));
          break;
        case "enter":
          if (selected) (e.preventDefault(), setOpen(selected), setDetailFocus("title"));
          break;
        case "d":
        case "r":
        case "b":
          if (selected) (e.preventDefault(), setPicker({ id: selected, focus: k === "d" ? "date" : k === "r" ? "repeat" : "remind" }));
          break;
        case "e":
          if (selected) (e.preventDefault(), setOpen(selected), setDetailFocus("estimate"));
          break;
        case "o":
          if (selected) (e.preventDefault(), setOpen(selected), setExtra({ id: selected, kind: "place" }));
          break;
        case "f":
          if (selected) (e.preventDefault(), setOpen(selected), setDetailFocus("file"));
          break;
        case "m":
        case "t":
          if (selected) (e.preventDefault(), setOpen(selected), setDetailFocus(k === "m" ? "list" : "tag"));
          break;
        case "0":
        case "1":
        case "2":
        case "3":
          if (selected) (e.preventDefault(), store.editTask(selected, { priority: Number(k) as Priority }));
          break;
        case "delete":
        case "backspace":
          if (selected) (e.preventDefault(), removeTask(selected));
          break;
        case "?":
          e.preventDefault();
          setHelp(true);
          break;
        case "/":
          e.preventDefault();
          setPalette(true);
          break;
        case "escape":
          if (open) setOpen(null);
          else setSelected(null);
          break;
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
}
