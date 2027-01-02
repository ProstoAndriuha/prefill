import { useCallback, useEffect, useLayoutEffect } from "react";
import { codeApi } from "./api";
import { defaultModelForProvider } from "./OnboardingFlow";
import "./code.css";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
import type { useCodeShellState } from "./code-shell-state";
import { THEME_KEY, applyTheme, newestThreadFirst } from "./code-app-tools";
type Input = Pick<ShellProps, "me" | "onOpenSecurity"> & ReturnType<typeof useCodeShellState>;
export function useCodeWorkspaceLayout(input: Input) {
 const {
    theme,
    setUnauth,
    setLoaded,
    view,
    setView,
    setRightTab,
    mobilePane,
    setMobilePane,
    setExpanded,
    setTarget,
    width,
    inspectorOpen,
    setInspectorOpen,
    setThreads,
    setHasMoreThreads,
    historyLoadedRef,
    setRepos,
    setProviders,
    activeId,
    setActiveId,
    events,
    sentPrompts,
    liveText,
    approval,
    prompt,
    error,
    setError,
    sendPhase,
    showNewModal,
    setShowNewModal,
    setNewProvider,
    setNewModel,
    setNewEffort,
    scrollAnchorRef,
    composerRef,
    streamRef,
    stickToBottom,
    modalRef,
    inspectorRef,
    inspectorOpenerRef,
    timing,
    startHistory,
    activeIdRef,
    openInspector,
  } = input;
useEffect(() => {
    function reviewFile(event: Event) {
      const { path, line } = (event as CustomEvent).detail;
      setTarget({ path, line, nonce: performance.now() });
      setRightTab("review");
      openInspector();
    }
    function shortcut(event: KeyboardEvent) {
      if (view !== "threads" || !activeId || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const tool = mod && event.shiftKey && key === "e" ? "review" :
        event.ctrlKey && key === "`" ? "terminal" :
        mod && !event.shiftKey && key === "p" ? "new" : null;
      if (tool) {
        event.preventDefault();
        setRightTab(tool);
        openInspector();
      }
    }
    window.addEventListener("code:review-file", reviewFile);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("code:review-file", reviewFile);
      window.removeEventListener("keydown", shortcut);
    };
  }, [activeId, view, openInspector]);

  useEffect(() => {
    try { localStorage.setItem("code-review-width", String(width)); } catch { /* storage disabled */ }
  }, [width]);

  const closeInspector = useCallback(() => {
    setExpanded(false);
    setInspectorOpen(false);
    setMobilePane((pane) => pane === "inspector" ? "chat" : pane);
    const opener = inspectorOpenerRef.current;
    window.requestAnimationFrame(() => {
      if (opener?.isConnected) opener.focus();
    });
  }, []);

  useEffect(() => {
    if (!inspectorOpen && mobilePane !== "inspector") return;
    const panel = inspectorRef.current;
    (panel?.querySelector<HTMLInputElement>(".ws-body:not([hidden]) .ws-search input")
      ?? panel?.querySelector<HTMLElement>(".ws-tab [aria-selected=true]"))?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (event.key === "Escape" && !(event.target instanceof Element && event.target.closest(".xterm, .cm-editor"))) {
        event.preventDefault();
        closeInspector();
      }
      if (event.key !== "Tab" || !window.matchMedia("(min-width: 820px) and (max-width: 1179px)").matches || !panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), iframe, [tabindex='0']"))
        .filter((element) => element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inspectorOpen, mobilePane, closeInspector]);

  useEffect(() => {
    const input = composerRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  }, [prompt, view]);

  useEffect(() => {
    stickToBottom.current = true;
  }, [activeId]);

  useLayoutEffect(() => {
    timing.committed(activeId, events, events.length);
  }, [timing, activeId, events]);

  useLayoutEffect(() => {
    const anchor = scrollAnchorRef.current;
    const el = streamRef.current;
    if (!anchor || !el) return;
    scrollAnchorRef.current = null;
    el.scrollTop = anchor.top + el.scrollHeight - anchor.height;
  }, [events]);

  useEffect(() => {
    if (stickToBottom.current && streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [events, sentPrompts, liveText, approval, activeId, sendPhase, error]);

  useEffect(() => {
    if (!showNewModal) return;
    const previous = document.activeElement as HTMLElement | null;
    const modal = modalRef.current;
    const focusable = () => Array.from(modal?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']") ?? []);
    focusable()[0]?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setShowNewModal(false);
      if (e.key !== "Tab") return;
      const elements = focusable();
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    }
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus(); };
  }, [showNewModal]);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshAll = useCallback(async () => {
    try {
      const metadata = Promise.allSettled([codeApi.listRepos(), codeApi.listProviders()]).then(([reposResult, providersResult]) => {
        if (reposResult.status === "fulfilled") setRepos(reposResult.value);
        if (providersResult.status !== "fulfilled") return;
        const provList = providersResult.value;
        setProviders(provList);
        const savedDefault = provList.find((p) => p.provider !== "github" && p.is_default)
          ?? provList.find((p) => p.provider !== "github");
        if (savedDefault) {
          setNewProvider(savedDefault.provider);
          setNewModel(savedDefault.default_model || defaultModelForProvider(savedDefault.provider));
          setNewEffort("off");
        }
      });
      const list = await codeApi.listThreads();
      setUnauth(false);
      setThreads((previous) => {
        if (!historyLoadedRef.current) return list;
        const ids = new Set(list.map((thread) => thread.id));
        return [...list, ...previous.filter((thread) => !ids.has(thread.id))]
          .sort(newestThreadFirst);
      });
      if (!historyLoadedRef.current) setHasMoreThreads(list.length === 200);
      if (list.length === 0) {
        await metadata;
        setView((v) => (v === "settings" ? "settings" : "onboarding"));
      } else {
        if (!activeIdRef.current) startHistory(list[0].id);
        setActiveId((prev) => prev ?? list[0].id);
      }
      setLoaded(true);
      await metadata;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load";
      if (msg.toLowerCase().includes("unauth") || msg.includes("401")) {
        setUnauth(true);
      } else {
        setError(msg);
      }
      setLoaded(true);
    }
  }, [startHistory]);
 return { closeInspector, refreshAll };
}
