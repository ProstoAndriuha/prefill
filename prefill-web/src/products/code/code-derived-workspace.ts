import { useCallback, useMemo, useState } from "react";
import { codeApi } from "./api";
import { type WorkspaceHandle } from "./Workspace";
import { usePortalDiscovery } from "./usePortalDiscovery";
import { isRunningPortal } from "./portalDiscovery";
import { reviewFingerprint, reviewPrefix } from "./findings";
import { checkResults } from "./readiness";
import { useFindings } from "./ReviewFindings";
import "./code.css";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
import type { useCodeShellState } from "./code-shell-state";
import type { useCodeWorkspaceLayout } from "./code-workspace-layout";
import type { useCodeThreadHistory } from "./code-thread-history";
import type { useCodeLiveConnection } from "./code-live-connection";
import type { useCodePromptDelivery } from "./code-prompt-delivery";
import type { useCodeThreadActions } from "./code-thread-actions";
import { friendlyError, TimelineItem, buildTimeline } from "./code-app-tools";
type Input = Pick<ShellProps, "me" | "onOpenSecurity"> & ReturnType<typeof useCodeShellState> & ReturnType<typeof useCodeWorkspaceLayout> & ReturnType<typeof useCodeThreadHistory> & ReturnType<typeof useCodeLiveConnection> & ReturnType<typeof useCodePromptDelivery> & ReturnType<typeof useCodeThreadActions>;
export function useCodeDerivedWorkspace(input: Input) {
 const {
    view,
    setRightTab,
    setMobilePane,
    activeId,
    events,
    sentPrompts,
    setPrompt,
    diff,
    setDiff,
    diffLoading,
    setDiffLoading,
    setDiffError,
    sendPhase,
    diffRequestRef,
    manualDiffRef,
    activeIdRef,
    activeThread,
    activeThreadRef,
    openInspector,
    ensureRunnerReady,
    sendPromptText,
  } = input;
async function handleRefreshDiff() {
    const thread = activeThreadRef.current;
    if (!thread || manualDiffRef.current !== null) return;
    const request = ++diffRequestRef.current;
    manualDiffRef.current = request;
    const current = () => activeIdRef.current === thread.id && request === diffRequestRef.current;
    setDiffLoading(true);
    setDiffError(null);
    try {
      await ensureRunnerReady(thread, false);
      if (!current()) return;
      const result = await codeApi.getDiff(thread.id);
      if (current()) setDiff(result);
    } catch (err) {
      if (current()) setDiffError(friendlyError(err instanceof Error ? err.message : "Could not load diff"));
    } finally {
      if (manualDiffRef.current === request) manualDiffRef.current = null;
      if (current()) setDiffLoading(false);
    }
  }

  const timeline = useMemo(() => buildTimeline(events, sentPrompts), [events, sentPrompts]);
  const archived = activeThread?.runner_mode === "local";
  const isRunning = !!activeThread
    && !archived && activeThread.sandbox_state === "running"
    && ["running", "streaming", "running_tools", "compacting", "awaiting_approval"].includes(activeThread.agent_state);
  const findings = useFindings(activeId ?? "", timeline, diff, sendPromptText, isRunning || !!sendPhase, diffLoading, () => void handleRefreshDiff());

  const snapshot = useMemo(() => diff?.diff ? reviewFingerprint(diff.diff) : "", [diff]);
  const startup = useMemo(() => {
    let first = timeline.length - 1;
    while (first >= 0 && !(timeline[first].kind === "user" && timeline[first].body.startsWith("Start the preview using "))) first--;
    if (first < 0) return null;
    const output: string[] = [];
    for (const item of timeline.slice(first + 1)) {
      if (item.kind === "user") break;
      if (item.body) output.push(item.body.slice(-8000));
      if (item.kind !== "tool") break;
    }
    return output.join("\n").slice(-16000) || "Waiting for startup output…";
  }, [timeline]);
  const checks = useMemo(() => checkResults(timeline, snapshot), [timeline, snapshot]);
  const running = activeThread?.sandbox_state === "running";
  const discovery = usePortalDiscovery(activeId ?? "", !!activeId && running && !archived && view === "threads");
  const previewRunning = running && discovery.portals.some(isRunningPortal);
  const [progress, setProgress] = useState<{ key: string; viewed: number; total: number }>();
  const progressKey = JSON.stringify([activeId, snapshot]);
  const onProgress = useCallback((viewed: number, total: number) =>
    setProgress({key: progressKey, viewed, total}), [progressKey]);
  function showTab(tab: Parameters<WorkspaceHandle["open"]>[0]) {
    setRightTab(tab);
    openInspector();
  }
  async function submitReview(prompt: string) {
    const sent = await sendPromptText(prompt);
    if (sent && prompt.startsWith(reviewPrefix) && activeIdRef.current === activeId) showTab("findings");
    return sent;
  }

  function sendPreviewPrompt(note: string) {
    void sendPromptText(note).then(sent => {
      if (!sent && activeIdRef.current === activeId) {
        setPrompt(draft => draft ? draft + "\n\n" + note : note);
        setMobilePane("chat");
      }
    });
  }



  const lastResponse = timeline.at(-1)?.kind === "assistant" ? timeline.at(-1)?.id : undefined;
  const groups: TimelineItem[][] = [];
  for (const item of timeline) {
    const last = groups[groups.length - 1];
    if (item.kind === "tool" && last?.[0].kind === "tool") last.push(item);
    else groups.push([item]);
  }
  const isWide = view === "settings" || view === "onboarding";
 return {
    handleRefreshDiff, timeline, archived, isRunning, findings, snapshot, startup, checks,
    running, discovery, previewRunning, progress, setProgress, progressKey, onProgress, showTab,
    submitReview, sendPreviewPrompt, lastResponse, groups, isWide,
  };
}
