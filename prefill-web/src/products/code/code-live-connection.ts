import { useLayoutEffect } from "react";
import { codeApi, type StreamEvent } from "./api";
import { historySnapshot, isStreamEvent, mergeThreadEvents } from "./threadReplay";
import "./code.css";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
import type { useCodeShellState } from "./code-shell-state";
import type { useCodeWorkspaceLayout } from "./code-workspace-layout";
import type { useCodeThreadHistory } from "./code-thread-history";
type Input = Pick<ShellProps, "me" | "onOpenSecurity"> & ReturnType<typeof useCodeShellState> & ReturnType<typeof useCodeWorkspaceLayout> & ReturnType<typeof useCodeThreadHistory>;
export function useCodeLiveConnection(input: Input) {
 const {
    me,
    setTarget,
    setThreads,
    activeId,
    setEvents,
    removePending,
    setLiveText,
    setApproval,
    setDiff,
    setDiffRevision,
    setDiffLoading,
    setDiffError,
    setWsState,
    setHistoryLoadingThread,
    setOlderLoading,
    setHasOlderEvents,
    setEventHistoryError,
    historyRetry,
    setRewindPending,
    commandEventRef,
    clearApprovalRef,
    loadOlderRef,
    scrollAnchorRef,
    streamRef,
    stickToBottom,
    diffRequestRef,
    manualDiffRef,
    lastSeqRef,
    replayCache,
    historyRequests,
    selectedRequestRef,
    timing,
    coldTiming,
    approvalRef,
    refreshAll,
  } = input;
useLayoutEffect(() => {
    if (!activeId) return;
    const cacheKey = me.user.id + ":" + activeId;
    const cached = coldTiming ? undefined : replayCache.get(cacheKey);
    timing.cacheUsed(activeId, !!cached);
    const abort = new AbortController();
    let allEvents = cached?.events.slice() ?? [];
    let maxStoredSeq = allEvents.reduce((max, event) => Math.max(max, event.seq), 0);
    const seen = new Set(allEvents.filter(event => event.seq > 0).map(event => event.seq));
    let currentLiveText = cached?.liveText ?? "";
    let currentApproval = cached?.approval ?? null;
    let size = cached?.size ?? 0;
    let hasMore = cached?.hasMore ?? false;
    let beforeSeq = cached?.nextBeforeSeq ?? null;
    let ready = !!cached;
    let cancelled = false;
    let olderBusy = false;
    let source: EventSource | undefined;
    let frame: number | undefined;
    let completionTimer: number | undefined;
    const earlyEvents: StreamEvent[] = [];
    setTarget(undefined);
    const initialEvents = allEvents.slice();
    if (cached) timing.expectCommit(activeId, initialEvents);
    setEvents(initialEvents);
    setLiveText(currentLiveText);
    setApproval(currentApproval);
    approvalRef.current = currentApproval;
    setHasOlderEvents(hasMore);
    setOlderLoading(false);
    setHistoryLoadingThread(!ready);
    setEventHistoryError(null);
    setWsState("connecting");
    setDiff(null);
    setDiffLoading(false);
    setDiffError(null);
    diffRequestRef.current++;
    manualDiffRef.current = null;
    setRewindPending(null);
    lastSeqRef.current = cached?.lastSeq ?? 0;

    function flush() {
      frame = undefined;
      if (cancelled) return;
      setEvents(allEvents.slice());
      setLiveText(currentLiveText);
      approvalRef.current = currentApproval;
      setApproval(currentApproval);
    }
    function schedule() {
      if (frame === undefined) frame = window.requestAnimationFrame(flush);
    }
    function applyEvent(event: StreamEvent, live: boolean) {
      if (event.seq > 0 && seen.has(event.seq)) return;
      if (event.seq > 0) seen.add(event.seq);
      const p = event.payload;
      size += JSON.stringify(event).length;
      if (activeId && event.kind === "user_prompt" && p.request_id) {
        const requestId = String(p.request_id);
        removePending(activeId, new Set([requestId]));
      }
      if (event.kind === "text_delta") {
        currentLiveText += String(p.text ?? "");
      } else if (event.kind !== "thinking_delta") {
        // Keep public text from intermediate steps with its tool, separate from the final answer.
        if (event.kind === "tool_start" && currentLiveText.trim()) {
          event = { ...event, payload: { ...p, progress: currentLiveText.trim() } };
          currentLiveText = "";
        }
        if (event.seq <= 0 || event.seq > maxStoredSeq) allEvents.push(event);
        else allEvents = mergeThreadEvents(allEvents, [event]);
        maxStoredSeq = Math.max(maxStoredSeq, event.seq);
      }
      if (event.kind === "done" || event.kind === "error" || (event.kind === "state_changed" && p.state === "idle")) {
        currentLiveText = "";
        currentApproval = null;
      }
      if (event.kind === "approval_required") {
        currentApproval = { id: String(p.id ?? ""), name: String(p.name ?? ""), risk: String(p.risk ?? "write"), preview: String(p.preview ?? "") };
      }
      if (event.kind === "state_changed" && p.state) {
        const state = String(p.state);
        setThreads(previous => previous.map(thread => thread.id === activeId ? { ...thread, agent_state: state } : thread));
      }
      if (live && event.kind === "done") {
        if (completionTimer !== undefined) window.clearTimeout(completionTimer);
        completionTimer = window.setTimeout(() => {
          setDiffRevision(revision => revision + 1);
          void refreshAll();
        }, 250);
      }
      if (live && event.kind === "rewound") setDiffRevision(revision => revision + 1);
      if (event.kind === "error") setRewindPending(null);
      approvalRef.current = currentApproval;
      if (event.kind === "user_prompt") flush();
      else schedule();
    }
    commandEventRef.current = event => {
      if (cancelled) return;
      if (!ready) earlyEvents.push(event);
      else applyEvent(event, true);
    };
    clearApprovalRef.current = id => {
      if (currentApproval?.id !== id) return;
      currentApproval = null;
      approvalRef.current = null;
      schedule();
    };
    loadOlderRef.current = () => {
      if (!ready || !hasMore || beforeSeq === null || olderBusy) return;
      olderBusy = true;
      setOlderLoading(true);
      setEventHistoryError(null);
      void codeApi.threadEvents(activeId, beforeSeq, abort.signal).then(page => {
        if (cancelled) return;
        const el = streamRef.current;
        if (el) scrollAnchorRef.current = { height: el.scrollHeight, top: el.scrollTop };
        stickToBottom.current = false;
        const older = page.events.filter(event => event.seq > 0 && !seen.has(event.seq));
        allEvents = [...older, ...allEvents];
        for (const event of page.events) if (event.seq > 0) { seen.add(event.seq); maxStoredSeq = Math.max(maxStoredSeq, event.seq); }
        size += JSON.stringify(page.events).length;
        hasMore = page.has_more && page.next_before_seq !== beforeSeq;
        beforeSeq = page.next_before_seq;
        setHasOlderEvents(hasMore);
        setEvents(allEvents.slice());
      }).catch(err => {
        if (!cancelled) setEventHistoryError(err instanceof Error ? err.message : "Could not load older messages.");
      }).finally(() => {
        olderBusy = false;
        if (!cancelled) setOlderLoading(false);
      });
    };
    function connect() {
      if (cancelled) return;
      source = new EventSource(codeApi.threadStreamUrl(activeId!, lastSeqRef.current), { withCredentials: true });
      source.onopen = () => { if (!cancelled) setWsState("open"); };
      source.onerror = () => { if (!cancelled) setWsState("reconnecting"); };
      source.onmessage = message => {
        if (cancelled) return;
        try {
          const event: unknown = JSON.parse(message.data);
          if (!isStreamEvent(event)) return;
          if (event.seq > lastSeqRef.current) lastSeqRef.current = event.seq;
          applyEvent(event, true);
        } catch { /* Ignore malformed stream messages. */ }
      };
    }
    const selectedRequest = selectedRequestRef.current?.id === activeId ? selectedRequestRef.current.promise : undefined;
    if (selectedRequest) selectedRequestRef.current = null;
    if (cached) connect();
    else void (selectedRequest ?? historyRequests.get(activeId, () =>
      timing.request(activeId, "selection", mark => codeApi.threadEvents(activeId, undefined, undefined, mark, "high"))
    )).then(page => {
      if (cancelled) return;
      const snapshot = historySnapshot(page);
      allEvents = snapshot.events.slice();
      for (const event of allEvents) if (event.seq > 0) { seen.add(event.seq); maxStoredSeq = Math.max(maxStoredSeq, event.seq); }
      currentLiveText = snapshot.liveText;
      currentApproval = snapshot.approval;
      size = snapshot.size;
      hasMore = snapshot.hasMore;
      beforeSeq = snapshot.nextBeforeSeq;
      lastSeqRef.current = snapshot.lastSeq;
      ready = true;
      setHasOlderEvents(hasMore);
      setHistoryLoadingThread(false);
      const loadedEvents = allEvents.slice();
      timing.expectCommit(activeId, loadedEvents);
      setEvents(loadedEvents);
      setLiveText(currentLiveText);
      approvalRef.current = currentApproval;
      setApproval(currentApproval);
      const acknowledged = new Set(allEvents.filter(event => event.kind === "user_prompt").map(event => String(event.payload.request_id ?? "")));
      if (acknowledged.size) removePending(activeId, acknowledged);
      for (const event of earlyEvents) applyEvent(event, true);
      connect();
    }).catch(err => {
      if (cancelled) return;
      setHistoryLoadingThread(false);
      setEventHistoryError(err instanceof Error ? err.message : "Could not load thread history.");
    });
    return () => {
      cancelled = true;
      abort.abort();
      if (ready && !coldTiming) replayCache.set(cacheKey, {
        events: allEvents.filter(event => event.seq > 0), lastSeq: lastSeqRef.current, size,
        hasMore, nextBeforeSeq: beforeSeq, liveText: currentLiveText, approval: currentApproval,
      });
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      if (completionTimer !== undefined) window.clearTimeout(completionTimer);
      source?.close();
      commandEventRef.current = null;
      clearApprovalRef.current = null;
      loadOlderRef.current = null;
      scrollAnchorRef.current = null;
    };
  }, [activeId, me.user.id, replayCache, historyRequests, refreshAll, historyRetry, timing, coldTiming]);
 return {  };
}
