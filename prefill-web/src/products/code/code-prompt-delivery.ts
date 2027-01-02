import { restoreDraft } from "./promptDelivery";
import { useCallback, useEffect } from "react";
import { codeApi, type ThreadRow } from "./api";
import { repoKey } from "./repoNames";
import { isStreamEvent } from "./threadReplay";
import "./code.css";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
import type { useCodeShellState } from "./code-shell-state";
import type { useCodeWorkspaceLayout } from "./code-workspace-layout";
import type { useCodeThreadHistory } from "./code-thread-history";
import type { useCodeLiveConnection } from "./code-live-connection";
import { friendlyError } from "./code-app-tools";
type Input = Pick<ShellProps, "me" | "onOpenSecurity"> & ReturnType<typeof useCodeShellState> & ReturnType<typeof useCodeWorkspaceLayout> & ReturnType<typeof useCodeThreadHistory> & ReturnType<typeof useCodeLiveConnection>;
export function useCodePromptDelivery(input: Input) {
 const {
    setShowNewModal,
    setDiskRecovery,
    setRecoveryLoading,
    setRecoveryThreads,
    selections,
    setSelections,
    setThreads,
    setDeleteTarget,
    setDeleteError,
    repos,
    activeId,
    setPendingByThread,
    removePending,
    setDrafts,
    setDiff,
    diffRevision,
    setError,
    wsState,
    delivery,
    setDelivery,
    setRewindPending,
    commandEventRef,
    stickToBottom,
    diffRequestRef,
    manualDiffRef,
    readinessRef,
    queuedPromptRef,
    sendingRef,
    activeIdRef,
    eventCountRef,
    activeThread,
    activeThreadRef,
  } = input;
useEffect(() => {
    if (!activeId || wsState !== "open" || !activeThread || manualDiffRef.current !== null || activeThread.runner_mode !== "agent37" || activeThread.sandbox_state !== "running") return;
    let cancelled = false;
    const request = ++diffRequestRef.current;
    void codeApi.getDiff(activeId).then((result) => {
      if (!cancelled && activeIdRef.current === activeId && request === diffRequestRef.current) setDiff(result);
    }).catch(() => {
      // A sleeping or disconnected runner cannot provide a live workspace diff.
    });
    return () => { cancelled = true; };
  }, [activeId, wsState, activeThread?.runner_mode, activeThread?.sandbox_state, diffRevision]);

  const sendCmd = useCallback(async (cmd: Record<string, unknown>) => {
    const id = activeIdRef.current;
    if (!id) return false;
    setError(null);
    try {
      const result = await codeApi.threadCommand(id, cmd);
      if (activeIdRef.current === id && result.event && isStreamEvent(result.event)) commandEventRef.current?.(result.event);
      return true;
    } catch (err) {
      if (activeIdRef.current === id) setError(friendlyError(err instanceof Error ? err.message : "Could not send command."));
      return false;
    }
  }, []);

  const ensureRunnerReady = useCallback(async (thread: ThreadRow, reportProgress = true) => {
    if (thread.runner_mode !== "agent37") throw new Error("This thread is read-only.");
    const existing = readinessRef.current.get(thread.id);
    if (existing) {
      if (reportProgress) setDelivery({ id: thread.id, phase: "connecting" });
      return existing;
    }
    const operation = (async () => {
      const alreadyReady = thread.sandbox_state === "running" && (await codeApi.threadReady(thread.id)).ready;
      if (alreadyReady) return;
      if (reportProgress && activeIdRef.current === thread.id) setDelivery({ id: thread.id, phase: "waking" });
      try {
        await codeApi.wakeThread(thread.id);
      } catch (err) {
        if (err instanceof Error && err.message.includes("compute_disk_limit")) void openDiskRecovery();
        throw err;
      }
      setThreads((prev) => prev.map((t) => t.id === thread.id ? { ...t, sandbox_state: "running" } : t));
      if (reportProgress && activeIdRef.current === thread.id) setDelivery({ id: thread.id, phase: "connecting" });
      for (let attempt = 0; attempt < 45 && activeIdRef.current === thread.id; attempt++) {
        if ((await codeApi.threadReady(thread.id)).ready) return;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 1000));
      }
      throw new Error("The sandbox is still connecting. Try again.");
    })();
    readinessRef.current.set(thread.id, operation);
    try { await operation; }
    finally { if (readinessRef.current.get(thread.id) === operation) readinessRef.current.delete(thread.id); }
  }, []);

  const sendPromptText = useCallback(
    async (text: string) => {
      const clean = text.trim();
      const thread = activeThreadRef.current;
      if (!clean || !thread || sendingRef.current) return false;
      const requestId = crypto.randomUUID();
      const pending = { text: clean, afterEvent: eventCountRef.current, requestId };
      sendingRef.current = true;
      stickToBottom.current = true;
      setError(null);
      setDelivery({ id: thread.id, phase: thread.sandbox_state === "running" ? "sending" : "waking" });
      setPendingByThread(previous => ({
        ...previous, [thread.id]: [...(previous[thread.id] ?? []), pending],
      }));
      let sent = false;
      try {
        await ensureRunnerReady(thread);
        if (activeIdRef.current !== thread.id) return false;
        setDelivery({ id: thread.id, phase: "sending" });
        setDiff(null);
        const selection = selections[thread.id];
        sent = await sendCmd({ kind: "prompt", text: clean, request_id: requestId, selection });
        if (sent && thread.title === "New thread") {
          // Resolve only after acceptance. A manual rename during this fetch wins.
          void codeApi.getThread(thread.id).then(updated => {
            setThreads(rows => rows.map(row => row.id === thread.id && row.title === thread.title
              ? { ...row, title: updated.title } : row));
          }).catch(() => { /* The normal history refresh also resolves the title. */ });
        }
        if (sent && selection) {
          setThreads(rows => rows.map(row => row.id === thread.id
            ? { ...row, model: selection.model, reasoning_effort: selection.effort } : row));
          setSelections(previous => {
            const next = { ...previous };
            delete next[thread.id];
            return next;
          });
        }
        return sent;
      } catch (err) {
        if (activeIdRef.current === thread.id) setError(friendlyError(err instanceof Error ? err.message : "Could not send message. Try again."));
        return false;
      } finally {
        if (!sent) removePending(thread.id, new Set([requestId]));
        sendingRef.current = false;
        setDelivery(null);
      }
    },
    [ensureRunnerReady, sendCmd, selections, removePending],
  );

  async function rewindTurn(id: string) {
    const thread = activeThreadRef.current;
    if (!thread || sendingRef.current) return;
    if (!window.confirm("Rewind the latest turn? Files changed since its checkpoint will be restored. Changes made after that checkpoint may be lost.")) return;
    sendingRef.current = true;
    setError(null);
    try {
      setDelivery({ id: thread.id, phase: "rewinding" });
      await ensureRunnerReady(thread, false);
      if (activeIdRef.current === thread.id) {
        setRewindPending(id);
        if (!await sendCmd({ kind: "rewind", steps: 1 }) && activeIdRef.current === thread.id) setRewindPending(null);
      }
    } catch (err) {
      if (activeIdRef.current === thread.id) setError(friendlyError(err instanceof Error ? err.message : "Could not rewind turn."));
    } finally {
      sendingRef.current = false;
      setDelivery(null);
    }
  }

  useEffect(() => {
    if (sendingRef.current || !activeId || queuedPromptRef.current?.threadId !== activeId) return;
    const text = queuedPromptRef.current.text;
    queuedPromptRef.current = null;
    void sendPromptText(text).then((sent) => {
      if (!sent) setDrafts(previous => restoreDraft(previous, activeId, text));
    });
  }, [activeId, wsState, delivery, sendPromptText]);

  async function allThreadsForActions(repoId?: string): Promise<ThreadRow[]> {
    const result: ThreadRow[] = [];
    const seen = new Set<string>();
    let cursor: ThreadRow | undefined;
    for (;;) {
      const page = await codeApi.listThreads(cursor, repoId);
      const fresh = page.filter((thread) => !seen.has(thread.id));
      fresh.forEach((thread) => seen.add(thread.id));
      result.push(...fresh);
      if (page.length < 200) return result;
      if (!fresh.length) throw new Error("Thread history could not advance. Try again.");
      cursor = page[page.length - 1];
    }
  }

  function requestDeleteThread(thread: ThreadRow) {
    setDeleteError(null);
    setDeleteTarget({ label: thread.title, ids: [thread.id] });
  }

  async function requestDeleteProject(name: string | null) {
    setDeleteError(null);
    try {
      const all = await allThreadsForActions();
      const ids = all.filter((thread) => {
        if (name === null) return !thread.repo_id;
        const repo = repos.find((item) => item.id === thread.repo_id);
        return repo && repoKey(repo.full_name) === repoKey(name);
      }).map((thread) => thread.id);
      const repoIds = name === null ? [] : repos.filter((repo) => repoKey(repo.full_name) === repoKey(name)).map((repo) => repo.id);
      if (!ids.length && !repoIds.length) { setError("No matching project found."); return; }
      setDeleteTarget({ label: name ?? "No repository", ids, repoIds, project: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load project history.");
    }
  }

  async function openDiskRecovery() {
    setShowNewModal(false);
    setDiskRecovery(true);
    setRecoveryLoading(true);
    setDeleteError(null);
    try {
      const all = await allThreadsForActions();
      setRecoveryThreads(all.filter((thread) => thread.runner_mode === "agent37" && (thread.has_cloud_disk ?? !!thread.compute_expires_at)));
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not load cloud threads.");
    } finally { setRecoveryLoading(false); }
  }

 return {
    openDiskRecovery, sendCmd, ensureRunnerReady, sendPromptText, rewindTurn,
    allThreadsForActions, requestDeleteThread, requestDeleteProject,
  };
}
