import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { AppMenuButton, AppRail } from "../../../../prefill-notes/apps/notes-web/src/AppRail";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
import { SuiteWordmark } from "../../SuiteWordmark";
import {
  codeApi,
  type GitDiffResult,
  type ProviderRow,
  type RepoRow,
  type RunnerRow,
  type StreamEvent,
  type ThreadRow,
  type UsageSummary,
} from "./api";
import { ResponseCard, ToolCard, StatusCard } from "./ResponseView";
import { defaultModelForProvider, OnboardingFlow } from "./OnboardingFlow";
import { PortalPanel } from "./PortalPanel";
import { useFindings } from "./ReviewFindings";
import { PrPanel } from "./PrPanel";
import { ReviewPanel } from "./ReviewPanel";
import { CodeIcon } from "./CodeIcon";
import { MODEL_PROVIDERS, ModelPicker } from "./ModelPicker";
import { ThreadHistory } from "./ThreadHistory";
import { cleanRepoName, findSavedRepo, newLocalRepoId, uniqueRepos } from "./repoNames";
import { TurnChanges, WorkspaceChanges } from "./TurnChanges";
import { recordedChanges, type TurnChange } from "./diffStats";
import "./code.css";

function friendlyError(raw: string): string {
  if (raw.includes("compute_quota_exhausted")) return "Your monthly cloud compute allowance is exhausted. Use a local runner or review your plan.";
  if (raw.includes("compute_disk_limit")) return "Your retained cloud disk limit is reached. Delete an unused cloud thread to free a slot.";
  if (raw.includes("compute_concurrency_limit")) return "Your cloud concurrency limit is reached. Wait for another machine to sleep.";
  if (raw.includes("compute_size_unavailable")) return "This machine size is unavailable on your current plan.";
  if (raw.includes("compute_already_running")) return "This cloud machine is already starting or running. Try reconnecting shortly.";
  if (raw.includes("runner_offline")) {
    return "The runner is offline. Check the runner connection and try sending again.";
  }
  if (raw.includes("sandbox_create_failed") || raw.includes("sandbox_start_failed") || raw.includes("sandbox_exec_failed")) {
    return "Could not start the cloud sandbox. Your draft is preserved. Try sending again.";
  }
  if (raw.includes("provider_key_not_configured")) {
    return "No API key saved for this provider. Add one in Settings & keys.";
  }
  if (raw.includes("502")) {
    return "The cloud sandbox service is temporarily unavailable. Try sending again.";
  }
  return raw;
}

const THEME_KEY = "prefill-theme";
const THEME_OPTIONS = ["auto", "paper", "sepia", "dark", "nord", "terminal"] as const;
type ThemePref = (typeof THEME_OPTIONS)[number];

function applyTheme(pref: ThemePref) {
  const resolved =
    pref === "auto"
      ? window.matchMedia?.("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "paper"
      : pref;
  if (resolved === "paper") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", resolved);
}

function readStoredTheme(): ThemePref {
  try {
    const raw = localStorage.getItem(THEME_KEY) as ThemePref | null;
    return raw && THEME_OPTIONS.includes(raw) ? raw : "auto";
  } catch {
    return "auto";
  }
}

interface PendingApproval {
  id: string;
  name: string;
  risk: string;
  preview: string;
}

interface TimelineItem {
  id: string;
  kind: "assistant" | "tool" | "status" | "user";
  title?: string;
  body: string;
  status?: "running" | "ok" | "error";
  changes?: TurnChange[];
  patches?: string[];
}

interface SessionPrompt {
  text: string;
  afterEvent: number;
  requestId: string;
}

function newestThreadFirst(a: ThreadRow, b: ThreadRow): number {
  const normalize = (date: string) => date.replace(/(?:\.(\d+))?Z$/, (_, fraction: string | undefined) => `.${(fraction ?? "").padEnd(9, "0")}Z`);
  return Date.parse(b.updated_at) - Date.parse(a.updated_at)
    || normalize(b.updated_at).localeCompare(normalize(a.updated_at))
    || b.id.localeCompare(a.id);
}

function buildTimeline(events: StreamEvent[], prompts: SessionPrompt[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();
  const persistedIds = new Set(events.filter((event) => event.kind === "user_prompt").map((event) => String(event.payload.request_id ?? "")));
  const pendingPrompts = prompts.filter((prompt) => !persistedIds.has(prompt.requestId));

  for (let i = 0; i < events.length; i++) {
    pendingPrompts.forEach((prompt) => {
      if (prompt.afterEvent === i) items.push({ id: `user-${prompt.requestId}`, kind: "user", body: prompt.text });
    });
    const ev = events[i];
    const p = ev.payload;
    if (ev.kind === "user_prompt") {
      items.push({ id: `user-${String(p.request_id ?? ev.seq)}`, kind: "user", body: String(p.text ?? "") });
    } else if (ev.kind === "tool_start") {
      const id = String(p.id ?? i);
      toolIndex.set(id, items.length);
      items.push({ id: `tool-${id}`, kind: "tool", title: String(p.name ?? "tool"), body: "", status: "running" });
    } else if (ev.kind === "tool_output_delta") {
      const idx = toolIndex.get(String(p.id ?? ""));
      if (idx !== undefined) items[idx].body += String(p.chunk ?? "");
    } else if (ev.kind === "tool_finished") {
      const id = String(p.tool_use_id ?? "");
      const idx = toolIndex.get(id);
      const isErr = Boolean(p.is_error);
      const content = String(p.content ?? "");
      if (idx !== undefined) {
        items[idx].status = isErr ? "error" : "ok";
        if (content) items[idx].body = content;
      } else {
        items.push({ id: `tool-fin-${i}`, kind: "tool", title: id || "tool", body: content, status: isErr ? "error" : "ok" });
      }
    } else if (ev.kind === "done") {
      const summary = p.summary as { final_text?: string } | undefined;
      if (summary?.final_text) items.push({ id: `done-${i}`, kind: "assistant", body: summary.final_text });
    } else if (ev.kind === "error") {
      items.push({ id: `err-${i}`, kind: "status", title: "Error", body: String(p.message ?? "Unknown error") });
    } else if (ev.kind === "rewound") {
      items.push({
        id: `rw-${i}`,
        kind: "status",
        title: "Rewound",
        body: `Restored ${String(p.files_restored ?? 0)} file(s), removed ${String(p.files_removed ?? 0)} file(s).`,
      });
    }
  }
  pendingPrompts.forEach((prompt) => {
    if (prompt.afterEvent >= events.length) items.push({ id: `user-${prompt.requestId}`, kind: "user", body: prompt.text });
  });
  let tools: TimelineItem[] = [];
  for (const item of items) {
    if (item.kind === "tool") tools.push(item);
    else {
      if (item.kind === "assistant") {
        item.changes = recordedChanges(tools);
        if (item.changes.length) item.patches = tools.filter(tool => recordedChanges([tool]).length).map(tool => tool.body);
      }
      tools = [];
    }
  }
  return items;
}

function activity(item: TimelineItem) {
  const name = item.title ?? "";
  if (/read|search|list|glob|grep/i.test(name)) return "reads and searches";
  if (/edit|write|patch/i.test(name)) return "edits";
  if (/shell|bash|exec/i.test(name)) return "commands";
  return "tool actions";
}

function ToolGroup({ items }: { items: TimelineItem[] }) {
  const failed = items.filter((item) => item.status === "error").length;
  const running = items.find((item) => item.status === "running");
  return (
    <details className="code-tool-group" open={failed > 0}>
      <summary>
        <CodeIcon name="terminal" size={14} />
        <span>{items.length} {activity(items[0])}{failed > 0 ? ` · ${failed} failed` : ""}</span>
        {running && <span className="code-pill running">Running {running.title}</span>}
      </summary>
      <div className="code-tool-group-items">
        {items.map((item) => <ToolCard key={item.id} title={item.title} body={item.body} status={item.status} />)}
      </div>
    </details>
  );
}

export function CodeApp({ me, onOpenSecurity }: ShellProps) {
  const [theme, setTheme] = useState<ThemePref>(() => readStoredTheme());
  const [unauth, setUnauth] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<"threads" | "onboarding" | "settings">("threads");
  const [rightTab, setRightTab] = useState<"review" | "findings" | "portal">("review");
  const [mobilePane, setMobilePane] = useState<"threads" | "chat" | "inspector">("chat");
  const [expanded, setExpanded] = useState(false);
  const [target, setTarget] = useState<{ path: string; line?: number; nonce: number }>();
  const [width, setWidth] = useState(() => {
    try { return Math.max(390, Math.min(1000, Number(localStorage.getItem("code-review-width")) || 510)); }
    catch { return 510; }
  });
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("prefill-code-sidebar") === "collapsed";
    } catch {
      return false;
    }
  });

  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [hasMoreThreads, setHasMoreThreads] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyLoadedRef = useRef(false);
  const historyLoadingRef = useRef(false);
  const [repos, setRepos] = useState<RepoRow[]>([]);
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [runners, setRunners] = useState<RunnerRow[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [events, setEvents] = useState<StreamEvent[]>([]);
  const [sentPrompts, setSentPrompts] = useState<SessionPrompt[]>([]);
  const [liveText, setLiveText] = useState("");
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const prompt = activeId ? drafts[activeId] ?? "" : "";
  const setPrompt = useCallback((value: SetStateAction<string>) => {
    if (!activeId) return;
    setDrafts((previous) => {
      const current = previous[activeId] ?? "";
      const next = typeof value === "function" ? value(current) : value;
      return current === next ? previous : { ...previous, [activeId]: next };
    });
  }, [activeId]);
  const [diff, setDiff] = useState<GitDiffResult | null>(null);
  const [diffRevision, setDiffRevision] = useState(0);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wsState, setWsState] = useState<"connecting" | "open" | "reconnecting">("connecting");
  const [sendPhase, setSendPhase] = useState<"waking" | "connecting" | null>(null);
  const [rewindPending, setRewindPending] = useState<string | null>(null);

  const [showNewModal, setShowNewModal] = useState(false);
  const [newWeight, setNewWeight] = useState(1);
  const [maxWeight, setMaxWeight] = useState(1);
  const [retentionHours, setRetentionHours] = useState(24);
  const [temporaryWorkspace, setTemporaryWorkspace] = useState(false);
  useEffect(() => {
    if (!showNewModal) return;
    let cancelled = false;
    void codeApi.compute().then((usage) => {
      if (!cancelled) {
        setMaxWeight(usage.limits.max_weight);
        setRetentionHours(usage.limits.retention_hours);
        setNewWeight((weight) => Math.min(weight, usage.limits.max_weight));
      }
    }).catch(() => { if (!cancelled) { setMaxWeight(1); setNewWeight(1); } });
    return () => { cancelled = true; };
  }, [showNewModal]);
  const [newMode, setNewMode] = useState<"agent37" | "local">("agent37");
  const [newRepoId, setNewRepoId] = useState("");
  const [newRepoSlug, setNewRepoSlug] = useState("");
  const [newBranch, setNewBranch] = useState("main");
  const [newProvider, setNewProvider] = useState("opencode-go");
  const [newModel, setNewModel] = useState("deepseek-v4.1-flash");
  const [newEffort, setNewEffort] = useState("off");
  const [newPrompt, setNewPrompt] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);

  const [newKeyProvider, setNewKeyProvider] = useState("openrouter");
  const [newKeyValue, setNewKeyValue] = useState("");
  const [newKeyBaseUrl, setNewKeyBaseUrl] = useState("");
  const [newRunnerName, setNewRunnerName] = useState("");
  const [createdRunnerToken, setCreatedRunnerToken] = useState<string | null>(null);
  const [repoInput, setRepoInput] = useState("");
  const [repoSetupInput, setRepoSetupInput] = useState("");

  const wsRef = useRef<WebSocket | null>(null);
  const socketThreadRef = useRef<string | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const modalRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const inspectorOpenerRef = useRef<HTMLElement | null>(null);
  const diffRequestRef = useRef(0);
  const manualDiffRef = useRef<number | null>(null);
  const readinessRef = useRef(new Map<string, Promise<void>>());
  const lastSeqRef = useRef<number>(0);
  const queuedPromptRef = useRef<{ threadId: string; text: string } | null>(null);
  const sendingRef = useRef(false);
  const unacknowledgedPromptRef = useRef<{ threadId: string; text: string; requestId: string } | null>(null);
  const activeIdRef = useRef(activeId);
  const eventCountRef = useRef(0);
  const sessionPromptsRef = useRef(new Map<string, SessionPrompt[]>());
  const sentPromptsRef = useRef(sentPrompts);
  const activeThread = threads.find((t) => t.id === activeId) ?? null;
  const activeThreadRef = useRef(activeThread);
  activeThreadRef.current = activeThread;
  activeIdRef.current = activeId;
  eventCountRef.current = events.length;
  sentPromptsRef.current = sentPrompts;

  const openInspector = useCallback(() => {
    inspectorOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setInspectorOpen(true);
    if (window.matchMedia("(max-width: 819px)").matches) setMobilePane("inspector");
  }, []);

  useEffect(() => {
    function reviewFile(event: Event) {
      const { path, line } = (event as CustomEvent).detail;
      setTarget({ path, line, nonce: performance.now() });
      setRightTab("review");
      openInspector();
    }
    function shortcut(event: KeyboardEvent) {
      if (view === "threads" && activeId && (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "e" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setRightTab("review");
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
    panel?.querySelector<HTMLButtonElement>(".code-inspector-close")?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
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

  useEffect(() => {
    if (stickToBottom.current && streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [events, sentPrompts, liveText, approval, activeId]);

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
      const [list, repoList, provList] = await Promise.all([
        codeApi.listThreads(),
        codeApi.listRepos(),
        codeApi.listProviders(),
      ]);
      setUnauth(false);
      setThreads((previous) => {
        if (!historyLoadedRef.current) return list;
        const ids = new Set(list.map((thread) => thread.id));
        return [...list, ...previous.filter((thread) => !ids.has(thread.id))]
          .sort(newestThreadFirst);
      });
      if (!historyLoadedRef.current) setHasMoreThreads(list.length === 200);
      setRepos(repoList);
      setProviders(provList);
      const savedDefault = provList.find((p) => p.provider !== "github" && p.is_default)
        ?? provList.find((p) => p.provider !== "github");
      if (savedDefault) {
        setNewProvider(savedDefault.provider);
        setNewModel(savedDefault.default_model || defaultModelForProvider(savedDefault.provider));
        setNewEffort("off");
      }
      if (list.length === 0) {
        setView((v) => (v === "settings" ? "settings" : "onboarding"));
      } else {
        setActiveId((prev) => prev ?? list[0].id);
      }
      setLoaded(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load";
      if (msg.toLowerCase().includes("unauth") || msg.includes("401")) {
        setUnauth(true);
      } else {
        setError(msg);
      }
      setLoaded(true);
    }
  }, []);

  const loadMoreThreads = useCallback(async () => {
    const cursor = threads.at(-1);
    if (!cursor || historyLoadingRef.current || !hasMoreThreads) return;
    historyLoadingRef.current = true;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const page = await codeApi.listThreads(cursor);
      if (page.length === 200 && page.at(-1)?.id === cursor.id) {
        throw new Error("Thread history could not advance. Try loading again.");
      }
      historyLoadedRef.current = true;
      setThreads((previous) => {
        const ids = new Set(previous.map((thread) => thread.id));
        return [...previous, ...page.filter((thread) => !ids.has(thread.id))]
          .sort(newestThreadFirst);
      });
      setHasMoreThreads(page.length === 200);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Could not load more threads.");
    } finally {
      historyLoadingRef.current = false;
      setHistoryLoading(false);
    }
  }, [threads, hasMoreThreads]);

  async function refreshSettings() {
    try {
      const [p, r, u, rp] = await Promise.all([
        codeApi.listProviders(),
        codeApi.listRunners(),
        codeApi.getUsage(),
        codeApi.listRepos(),
      ]);
      setProviders(p);
      setRunners(r);
      setUsage(u);
      setRepos(rp);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings");
    }
  }

  useEffect(() => {
    try {
      localStorage.setItem("prefill-code-sidebar", sidebarCollapsed ? "collapsed" : "open");
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (view === "settings") void refreshSettings();
  }, [view]);

  useEffect(() => {
    if (!activeId) return;
    setTarget(undefined);
    setEvents([]);
    setSentPrompts(sessionPromptsRef.current.get(activeId) ?? []);
    setLiveText("");
    setApproval(null);
    setDiff(null);
    setDiffLoading(false);
    setDiffError(null);
    diffRequestRef.current++;
    manualDiffRef.current = null;
    setRewindPending(null);
    lastSeqRef.current = 0;

    let cancelled = false;
    let retryMs = 1000;
    let timer: number | undefined;

    function connect() {
      if (cancelled || !activeId) return;
      setWsState((prev) => (prev === "open" ? "reconnecting" : "connecting"));
      const ws = new WebSocket(codeApi.threadWsUrl(activeId, lastSeqRef.current));
      wsRef.current = ws;
      socketThreadRef.current = activeId;
      ws.onopen = () => {
        retryMs = 1000;
        setWsState("open");
      };
      ws.onmessage = (msg) => {
        if (cancelled || socketThreadRef.current !== activeId) return;
        try {
          const ev = JSON.parse(msg.data as string) as StreamEvent;
          if (ev.kind === "error") setRewindPending(null);
          if (ev.seq > lastSeqRef.current) lastSeqRef.current = ev.seq;
          if (ev.kind === "error" && ev.seq === 0 && String(ev.payload.message ?? "").includes("Runner is offline")) {
            const pending = unacknowledgedPromptRef.current;
            if (pending?.threadId === activeId) {
              unacknowledgedPromptRef.current = null;
              setPrompt((draft) => draft && draft !== pending.text ? `${pending.text}\n\n${draft}` : pending.text);
              setSentPrompts((prev) => {
                return prev.filter((p) => p.requestId !== pending.requestId);
              });
            }
            setError("The runner is offline. Your draft is preserved. Try sending again.");
            return;
          }
          if (ev.kind !== "error") unacknowledgedPromptRef.current = null;
          if (ev.kind === "user_prompt" && ev.payload.request_id) {
            const requestId = String(ev.payload.request_id);
            setSentPrompts((prev) => prev.filter((prompt) => prompt.requestId !== requestId));
          }
          if (ev.kind === "text_delta") {
            setLiveText((prev) => prev + String(ev.payload.text ?? ""));
            return;
          }
          if (ev.kind === "thinking_delta") {
            // Reasoning deltas can contain private model reasoning.
            return;
          }
          if (ev.kind === "done") {
            setLiveText("");
            setDiffRevision((revision) => revision + 1);
            void refreshAll();
          }
          if (ev.kind === "error") setLiveText("");
          if (ev.kind === "rewound") setDiffRevision((revision) => revision + 1);
          if (ev.kind === "state_changed" && ev.payload.state) {
            const state = String(ev.payload.state);
            if (state === "idle") setLiveText("");
            setThreads((prev) => prev.map((thread) => thread.id === activeId ? { ...thread, agent_state: state } : thread));
          }
          if (ev.kind === "approval_required") {
            setApproval({
              id: String(ev.payload.id ?? ""),
              name: String(ev.payload.name ?? ""),
              risk: String(ev.payload.risk ?? "write"),
              preview: String(ev.payload.preview ?? ""),
            });
          }
          setEvents((prev) => [...prev, ev]);
        } catch {
          // ignore malformed frame
        }
      };
      ws.onclose = () => {
        if (wsRef.current === ws) { wsRef.current = null; socketThreadRef.current = null; }
        if (cancelled) return;
        setWsState("reconnecting");
        timer = window.setTimeout(() => {
          retryMs = Math.min(retryMs * 2, 10000);
          connect();
        }, retryMs);
      };
    }

    connect();
    return () => {
      cancelled = true;
      sessionPromptsRef.current.set(activeId, sentPromptsRef.current);
      if (timer !== undefined) window.clearTimeout(timer);
      wsRef.current?.close();
      wsRef.current = null;
      socketThreadRef.current = null;
    };
  }, [activeId, refreshAll]);

  useEffect(() => {
    if (!activeId || wsState !== "open" || !activeThread || manualDiffRef.current !== null || (activeThread.runner_mode === "agent37" && activeThread.sandbox_state !== "running")) return;
    let cancelled = false;
    const request = ++diffRequestRef.current;
    void codeApi.getDiff(activeId).then((result) => {
      if (!cancelled && activeIdRef.current === activeId && request === diffRequestRef.current) setDiff(result);
    }).catch(() => {
      // A sleeping or disconnected runner cannot provide a live workspace diff.
    });
    return () => { cancelled = true; };
  }, [activeId, wsState, activeThread?.runner_mode, activeThread?.sandbox_state, diffRevision]);

  const sendCmd = useCallback((cmd: Record<string, unknown>) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN || socketThreadRef.current !== activeIdRef.current) {
      setError("The thread connection is unavailable. Try again when it reconnects.");
      return false;
    }
    setError(null);
    wsRef.current.send(JSON.stringify(cmd));
    return true;
  }, []);

  const ensureRunnerReady = useCallback(async (thread: ThreadRow, reportProgress = true) => {
    if (thread.runner_mode !== "agent37") return;
    const existing = readinessRef.current.get(thread.id);
    if (existing) {
      if (reportProgress) setSendPhase("connecting");
      return existing;
    }
    const operation = (async () => {
      const alreadyReady = thread.sandbox_state === "running" && (await codeApi.threadReady(thread.id)).ready;
      if (!alreadyReady) {
        if (reportProgress && activeIdRef.current === thread.id) setSendPhase("waking");
        await codeApi.wakeThread(thread.id);
        setThreads((prev) => prev.map((t) => t.id === thread.id ? { ...t, sandbox_state: "running" } : t));
      }
      if (reportProgress && activeIdRef.current === thread.id) setSendPhase("connecting");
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
      sendingRef.current = true;
      setError(null);
      try {
        await ensureRunnerReady(thread);
        if (activeIdRef.current !== thread.id) return false;
        const requestId = crypto.randomUUID();
        if (!sendCmd({ kind: "prompt", text: clean, request_id: requestId })) return false;
        setDiff(null);
        unacknowledgedPromptRef.current = { threadId: thread.id, text: clean, requestId };
        setSentPrompts((prev) => [...prev, { text: clean, afterEvent: eventCountRef.current, requestId }]);
        return true;
      } catch (err) {
        if (activeIdRef.current === thread.id) setError(friendlyError(err instanceof Error ? err.message : "Could not send message. Try again."));
        return false;
      } finally {
        sendingRef.current = false;
        setSendPhase(null);
      }
    },
    [ensureRunnerReady, sendCmd],
  );

  async function rewindTurn(id: string) {
    const thread = activeThreadRef.current;
    if (!thread || sendingRef.current) return;
    if (!window.confirm("Rewind the latest turn? Files changed since its checkpoint will be restored. Changes made after that checkpoint may be lost.")) return;
    sendingRef.current = true;
    setError(null);
    try {
      await ensureRunnerReady(thread);
      if (activeIdRef.current === thread.id && sendCmd({ kind: "rewind", steps: 1 })) setRewindPending(id);
    } catch (err) {
      if (activeIdRef.current === thread.id) setError(friendlyError(err instanceof Error ? err.message : "Could not rewind turn."));
    } finally {
      sendingRef.current = false;
      setSendPhase(null);
    }
  }

  useEffect(() => {
    if (sendingRef.current || wsState !== "open" || !activeId || queuedPromptRef.current?.threadId !== activeId || socketThreadRef.current !== activeId || wsRef.current?.readyState !== WebSocket.OPEN) return;
    const text = queuedPromptRef.current.text;
    queuedPromptRef.current = null;
    setPrompt(text);
    void sendPromptText(text).then((sent) => {
      if (sent) setPrompt((draft) => draft === text ? "" : draft);
    });
  }, [activeId, wsState, sendPhase, sendPromptText]);

  async function handleCreateThread() {
    setCreating(true);
    setError(null);
    try {
      const existing = repos.find((repo) => repo.id === newRepoId) ?? findSavedRepo(repos, newRepoSlug);
      let repoId: string | null = existing?.id ?? null;
      if (!repoId && cleanRepoName(newRepoSlug).includes("/")) {
        const saved = await codeApi.upsertRepo({
          github_repo_id: newLocalRepoId(),
          full_name: cleanRepoName(newRepoSlug),
          default_branch: newBranch.trim() || "main",
        });
        repoId = saved.id;
      }
      const created = await codeApi.createThread({
        title: newTitle.trim() || existing?.full_name || cleanRepoName(newRepoSlug) || `Thread ${threads.length + 1}`,
        repo_id: repoId,
        base_branch: newBranch.trim() || "main",
        runner_mode: newMode,
        compute_weight: newMode === "agent37" ? newWeight : undefined,
        compute_auto_delete: newMode === "agent37" && temporaryWorkspace,
        provider: newProvider,
        model: newModel,
        reasoning_effort: newEffort,
      });
      if (newPrompt.trim()) queuedPromptRef.current = { threadId: created.id, text: newPrompt.trim() };
      setThreads((prev) => [created, ...prev]);
      setActiveId(created.id);
      setShowNewModal(false);
      setNewPrompt("");
      setNewTitle("");
      setTemporaryWorkspace(false);
      setView("threads");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start thread");
    } finally {
      setCreating(false);
    }
  }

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
  const isRunning = !!activeThread
    && (activeThread.runner_mode === "local" || activeThread.sandbox_state === "running")
    && wsState === "open"
    && ["running", "streaming", "awaiting_approval"].includes(activeThread.agent_state);
  const findings = useFindings(activeId ?? "", timeline, diff, sendPromptText, isRunning || !!sendPhase);

  if (unauth) {
    return (
      <>
        <AppRail current="code" onAccount={() => onOpenSecurity()} accountInitial={me.user.email[0]} accountLabel={me.user.email} />
        <div className="code-auth-gate">
          <div className="code-auth-card">
            <SuiteWordmark product="code" />
            <h1>Session expired</h1>
            <p>Reload to sign back into Prefill Code.</p>
            <div className="code-row">
              <button type="button" className="code-btn primary" onClick={() => location.reload()}>
                Reload
              </button>
            </div>
          </div>
        </div>
      </>
    );
  }

  const lastResponse = timeline.at(-1)?.kind === "assistant" ? timeline.at(-1)?.id : undefined;
  const groups: TimelineItem[][] = [];
  for (const item of timeline) {
    const last = groups[groups.length - 1];
    if (item.kind === "tool" && last?.[0].kind === "tool" && activity(item) === activity(last[0])) last.push(item);
    else groups.push([item]);
  }
  const isWide = view === "settings" || view === "onboarding";

  return (
    <>
      <AppRail
        current="code"
        onSettings={() => setView((v) => (v === "settings" ? (threads.length ? "threads" : "onboarding") : "settings"))}
        onAccount={() => onOpenSecurity()}
        accountInitial={me.user.email[0]}
        accountLabel={me.user.email}
      />
      <div
        style={{ "--review-width": width + "px" } as React.CSSProperties}
        className={`code-shell${expanded && inspectorOpen && rightTab === "review" ? " is-expanded-review" : ""}${isWide ? " is-wide" : ""}${inspectorOpen ? " is-inspector-open" : ""}${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}
        data-pane={view === "onboarding" ? "onboarding" : view === "settings" ? "settings" : mobilePane}
      >
        <aside className="code-sidebar">
          <div className="code-sidebar-head">
            <div className="code-brand-group"><AppMenuButton /><SuiteWordmark product="Code" /></div>
            <div className="code-row" style={{ gap: 4 }}>
              <button
                type="button"
                className="code-mini-btn"
                title="Collapse sidebar (⌘B)"
                aria-label="Collapse sidebar"
                onClick={() => setSidebarCollapsed(true)}
              >
                <CodeIcon name="sidebar" size={17} />
              </button>
            </div>
          </div>
          <div className="code-sidebar-actions">
            <button
              type="button"
              className="code-btn primary"
              onClick={() => setShowNewModal(true)}
            >
              <CodeIcon name="plus" size={16} /> New thread
            </button>
            <button
              type="button"
              className="code-btn"
              onClick={() => setView("onboarding")}
              title="Setup guide"
            >
              <CodeIcon name="book" size={16} /> Guide
            </button>
          </div>
          <ThreadHistory
            threads={threads}
            repos={repos}
            activeId={activeId}
            activePromptText={[...events.filter((event) => event.kind === "user_prompt").map((event) => String(event.payload.text ?? "")), ...sentPrompts.map((prompt) => prompt.text)].join("\n")}
            selected={view === "threads"}
            loaded={loaded}
            hasMore={hasMoreThreads}
            loadingMore={historyLoading}
            error={historyError}
            onLoadMore={() => void loadMoreThreads()}
            onSelect={(id) => {
              setActiveId(id);
              setView("threads");
              setMobilePane("chat");
            }}
          />
          <button
            type="button"
            className="suite-settings-entry"
            aria-current={view === "settings" ? "page" : undefined}
            onClick={() => setView("settings")}
          >
            <CodeIcon name="settings" size={17} /> Settings &amp; keys
          </button>
        </aside>

        {view === "onboarding" ? (
          <div className="code-main">
              <header className="code-topbar code-guide-header">
                <div className="code-brand-group"><AppMenuButton /><SuiteWordmark product="Code" /></div>
                {sidebarCollapsed && (
                <button type="button" className="code-mini-btn" title="Expand sidebar (⌘B)" onClick={() => setSidebarCollapsed(false)}>
                  ◧ Threads
                </button>
                )}
              </header>
            <OnboardingFlow
              providers={providers}
              repos={repos}
              onProviderSaved={refreshAll}
              onThreadStarted={(thread, initialPrompt) => {
                if (initialPrompt) queuedPromptRef.current = { threadId: thread.id, text: initialPrompt };
                setThreads((prev) => [thread, ...prev]);
                setActiveId(thread.id);
                setView("threads");
              }}
            />
          </div>
        ) : view === "settings" ? (
          <main className="code-settings-pane">
            <header className="code-topbar code-guide-header">
              <div className="code-brand-group"><AppMenuButton /><SuiteWordmark product="Code" /></div>
              <strong>Settings</strong>
            </header>
            {sidebarCollapsed && (
              <div>
                <button type="button" className="code-mini-btn" title="Expand sidebar (⌘B)" onClick={() => setSidebarCollapsed(false)}>
                  ◧ Show sidebar
                </button>
              </div>
            )}
            {error && <div className="code-card approval">{error}</div>}
            <section className="code-section">
              <h3>Appearance (Prefill Theme)</h3>
              <div className="code-row">
                {THEME_OPTIONS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`code-file-chip${theme === t ? " is-active" : ""}`}
                    onClick={() => setTheme(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </section>

            <section className="code-section">
              <h3>BYOK Model Providers &amp; AI Gateways (0% Markup)</h3>
              <div className="code-row" style={{ marginBottom: 8 }}>
                <select className="code-select" value={newKeyProvider} onChange={(e) => setNewKeyProvider(e.target.value)}>
                  {MODEL_PROVIDERS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                  <option value="github">GitHub Token (private repos &amp; PRs)</option>
                </select>
                <input
                  type="password"
                  className="code-input"
                  placeholder="Paste API / gateway / GitHub key (AES-256-GCM)"
                  value={newKeyValue}
                  onChange={(e) => setNewKeyValue(e.target.value)}
                />
                <button
                  type="button"
                  className="code-btn primary"
                  onClick={async () => {
                    if (!newKeyValue.trim()) return;
                    await codeApi.upsertProvider({
                      provider: newKeyProvider,
                      api_key: newKeyValue.trim(),
                      base_url: newKeyBaseUrl.trim() || undefined,
                      is_default: newKeyProvider !== "github",
                    });
                    setNewKeyValue("");
                    setNewKeyBaseUrl("");
                    await refreshSettings();
                  }}
                >
                  Save Key
                </button>
              </div>
              {(newKeyProvider === "cloudflare" || newKeyProvider === "custom" || newKeyProvider === "vercel") && (
                <input
                  className="code-input"
                  style={{ width: "100%", marginBottom: 10 }}
                  placeholder={
                    newKeyProvider === "cloudflare"
                      ? "https://gateway.ai.cloudflare.com/v1/<account_id>/<gateway>/compat"
                      : "Optional gateway base URL override (e.g. https://ai-gateway.vercel.sh/v1)"
                  }
                  value={newKeyBaseUrl}
                  onChange={(e) => setNewKeyBaseUrl(e.target.value)}
                />
              )}
              {providers.map((p) => (
                <div key={p.id} className="code-row" style={{ justifyContent: "space-between", padding: "6px 0" }}>
                  <span>{p.provider} ({p.label}) {p.is_default ? "· default" : ""}</span>
                  <button
                    type="button"
                    className="code-btn danger"
                    onClick={async () => {
                      await codeApi.deleteProvider(p.id);
                      await refreshSettings();
                    }}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </section>

            <section className="code-section">
              <h3>GitHub Repositories</h3>
              <div className="code-row" style={{ marginBottom: 12 }}>
                <input
                  className="code-input"
                  placeholder="owner/repo (e.g. sahil0x01/prefill)"
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                />
                <input
                  className="code-input"
                  placeholder="Optional setup script (e.g. pnpm install)"
                  value={repoSetupInput}
                  onChange={(e) => setRepoSetupInput(e.target.value)}
                />
                <button
                  type="button"
                  className="code-btn primary"
                  onClick={async () => {
                    const name = cleanRepoName(repoInput);
                    if (!name.includes("/")) return;
                    const existing = findSavedRepo(repos, name);
                    if (!existing || repoSetupInput.trim()) {
                    await codeApi.upsertRepo({
                      github_repo_id: existing?.github_repo_id ?? newLocalRepoId(),
                      full_name: existing?.full_name ?? name,
                      default_branch: existing?.default_branch,
                      private: existing?.private,
                      setup_script: repoSetupInput.trim() || undefined,
                    });
                    }
                    setRepoInput("");
                    setRepoSetupInput("");
                    await refreshSettings();
                  }}
                >
                  Add Repo
                </button>
              </div>
              {uniqueRepos(repos).map((r) => (
                <div key={r.id} className="code-row" style={{ justifyContent: "space-between", padding: "4px 0", fontSize: 13 }}>
                  <span>{r.full_name} <span style={{ color: "var(--color-muted)" }}>({r.default_branch})</span></span>
                  {r.setup_script && <code className="code-inline">{r.setup_script}</code>}
                </div>
              ))}
            </section>

            <section className="code-section">
              <h3>Local Runners (<code className="code-inline">ruy runner</code>)</h3>
              <div className="code-row" style={{ marginBottom: 12 }}>
                <input
                  className="code-input"
                  placeholder="Runner name (e.g. macbook-pro)"
                  value={newRunnerName}
                  onChange={(e) => setNewRunnerName(e.target.value)}
                />
                <button
                  type="button"
                  className="code-btn primary"
                  onClick={async () => {
                    if (!newRunnerName.trim()) return;
                    const res = await codeApi.createRunner(newRunnerName.trim());
                    setCreatedRunnerToken(res.token);
                    setNewRunnerName("");
                    await refreshSettings();
                  }}
                >
                  Create Token
                </button>
              </div>
              {createdRunnerToken && (
                <div className="code-card tool" style={{ marginBottom: 12 }}>
                  {`ruy runner --connect wss://${location.host}/code/api/ws/runner --token ${createdRunnerToken} --thread-id <THREAD_ID>`}
                </div>
              )}
              {runners.map((r) => (
                <div key={r.id} className="code-row" style={{ justifyContent: "space-between", padding: "6px 0" }}>
                  <span>
                    {r.name} <span className={`code-pill ${r.status === "online" ? "running" : ""}`}>{r.status}</span>
                  </span>
                  <button
                    type="button"
                    className="code-btn danger"
                    onClick={async () => {
                      await codeApi.deleteRunner(r.id);
                      await refreshSettings();
                    }}
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </section>

            {usage && (
              <section className="code-section">
                <h3>Usage &amp; Credits</h3>
                <div className="code-row" style={{ gap: 24, fontSize: 13 }}>
                  <span>Credits: ${(usage.balance_micros / 1_000_000).toFixed(2)}</span>
                  <span>Input: {usage.total_input_tok.toLocaleString()} tok</span>
                  <span>Output: {usage.total_output_tok.toLocaleString()} tok</span>
                  <span>Sandbox: {Math.round(usage.sandbox_active_s / 60)} min</span>
                </div>
              </section>
            )}
          </main>
        ) : (
          <>
            <main className="code-main">
              <header className="code-topbar">
                <div className="code-row" style={{ minWidth: 0 }}>
                  <span className={`code-mobile-brand${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}><AppMenuButton /><SuiteWordmark product="Code" /></span>
                  {sidebarCollapsed && (
                    <button
                      type="button"
                      className="code-mini-btn"
                      title="Expand sidebar (⌘B)"
                      aria-label="Expand sidebar"
                      onClick={() => setSidebarCollapsed(false)}
                    >
                      <CodeIcon name="sidebar" />
                    </button>
                  )}
                  <strong className="code-topbar-title">{activeThread?.title ?? "Workspace"}</strong>
                  {activeThread && (
                    <span className="code-topbar-meta" role="img" title={`Sandbox ${activeThread.sandbox_state}; connection ${wsState}`} aria-label={`Sandbox ${activeThread.sandbox_state}; connection ${wsState}`}>
                      <span className={`code-connection-dot ${wsState === "open" ? "is-connected" : ""}`} />
                      <span className="code-topbar-status-text">{wsState === "open" ? `Sandbox ${activeThread.sandbox_state}` : wsState}</span>
                    </span>
                  )}
                </div>
                {activeThread && (
                  <div className="code-row">
                    <button
                      type="button"
                      className="code-btn code-inspector-toggle"
                      aria-expanded={inspectorOpen}
                      aria-keyshortcuts="Control+Shift+E Meta+Shift+E"
                      onClick={() => {
                        if (inspectorOpen) closeInspector();
                        else openInspector();
                      }}
                    >
                      <CodeIcon name="panel" size={16} /> {inspectorOpen ? "Hide review" : "Review"}
                    </button>
                  </div>
                )}
              </header>

              <div className="code-stream" ref={streamRef} onScroll={(e) => {
                const el = e.currentTarget;
                stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}>
                {!events.length && !sentPrompts.length && !liveText && !approval && !error && (
                  <div className="code-welcome">
                    <div className="code-welcome-mark"><CodeIcon name="terminal" size={30} /></div>
                    <div className="code-welcome-kicker">Prefill Code</div>
                    <h1>What should we build?</h1>
                    <p>Describe a task and your coding agent can explore the workspace, make changes, and run checks.</p>
                    <div className="code-suggestions">
                      {([
                        ["spark", "Build a feature", "Implement a feature in this repository."],
                        ["bug", "Fix a bug", "Investigate and fix a bug in this repository."],
                        ["test", "Run tests", "Run the test suite and investigate any failures."],
                      ] as const).map(([icon, title, text]) => (
                        <button key={title} type="button" onClick={() => { setPrompt(text); composerRef.current?.focus(); }}>
                          <CodeIcon name={icon} size={18} /><span>{title}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {error && <div className="code-card approval" role="alert">{error}</div>}
                {groups.map((group) => {
                  const item = group[0];
                  if (group.length > 1) return <ToolGroup key={item.id} items={group} />;
                  return item.kind === "user" ? (
                    <div key={item.id} className="code-card user">
                      {item.body}
                    </div>
                  ) : item.kind === "tool" ? (
                    <ToolCard key={item.id} title={item.title} body={item.body} status={item.status} />
                  ) : item.kind === "assistant" ? (
                    <div key={item.id} className="code-response-turn">
                      <ResponseCard text={item.body} />
                      {!!item.changes?.length && <TurnChanges changes={item.changes} patches={item.patches} />}
                      {item.id === lastResponse && !isRunning && rewindPending !== item.id && (
                        <button type="button" className="code-turn-action" disabled={!!sendPhase} onClick={() => void rewindTurn(item.id)}>Undo turn</button>
                      )}
                    </div>
                  ) : (
                    <StatusCard key={item.id} title={item.title} body={item.body} />
                  );
                })}
                {liveText && (
                  <ResponseCard text={liveText} streaming />
                )}
                {activeThread?.pr_number && activeThread.pr_url?.startsWith("https://github.com/") && (
                  <div className="code-row code-thread-pr">
                    <a href={activeThread.pr_url} target="_blank" rel="noreferrer">Pull request #{activeThread.pr_number} ↗</a>
                    <button type="button" className="code-turn-action" onClick={() => {
                      setRightTab("review"); openInspector();
                      requestAnimationFrame(() => inspectorRef.current?.querySelector<HTMLButtonElement>(".code-pr-trigger")?.click());
                    }}>Checks and comments</button>
                  </div>
                )}
                {diff && !isRunning && <WorkspaceChanges diff={diff} onReview={() => {
                  setRightTab("review");
                  openInspector();
                }} />}
                {approval && (
                  <div className="code-card approval">
                    <div className="code-label">Approval required · {approval.risk}</div>
                    <div style={{ margin: "6px 0 10px", fontFamily: "var(--font-mono)", fontSize: 12.5 }}>
                      {approval.name}: {approval.preview}
                    </div>
                    <div className="code-row">
                      <button
                        type="button"
                        className="code-btn primary"
                        onClick={() => {
                          sendCmd({ kind: "approve", tool_use_id: approval.id });
                          setApproval(null);
                        }}
                      >
                        Allow once
                      </button>
                      <button
                        type="button"
                        className="code-btn"
                        onClick={() => {
                          sendCmd({ kind: "approve_session", tool_use_id: approval.id });
                          setApproval(null);
                        }}
                      >
                        Allow session
                      </button>
                      <button
                        type="button"
                        className="code-btn danger"
                        onClick={() => {
                          sendCmd({ kind: "deny", tool_use_id: approval.id, reason: "Denied by user" });
                          setApproval(null);
                        }}
                      >
                        Deny
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <form
                className="code-composer"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!prompt.trim()) return;
                  const submitted = prompt;
                  if (await sendPromptText(submitted)) setPrompt((draft) => draft === submitted ? "" : draft);
                }}
              >
                <div className="code-compose-box">
                  <textarea
                    ref={composerRef}
                    className="code-compose-input"
                    aria-label="Message Prefill Code"
                    placeholder="Ask Prefill Code to do something…"
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    rows={1}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                  <div className="code-compose-footer">
                    <span role="status">{sendPhase === "waking" ? "Waking sandbox…" : sendPhase === "connecting" ? "Connecting to sandbox…" : activeThread ? `${activeThread.model} · ${activeThread.reasoning_effort === "off" ? "default effort" : activeThread.reasoning_effort + " effort"}` : "No thread selected"}</span>
                    <div className="code-row">
                      {isRunning && <button type="button" className="code-btn" onClick={() => sendCmd({ kind: "cancel" })}>Stop</button>}
                      <button type="submit" className="code-send" aria-label="Send message" disabled={!prompt.trim() || !activeThread || !!sendPhase}>
                        <CodeIcon name="arrow" size={17} />
                      </button>
                    </div>
                  </div>
                </div>
                <div className="code-compose-hint">Enter to send <span>·</span> Shift + Enter for a new line</div>
              </form>
            </main>

            {inspectorOpen && <button type="button" className="code-inspector-backdrop" tabIndex={-1} aria-label="Close review panel" onClick={closeInspector} />}
            <section className="code-diff-pane" ref={inspectorRef} aria-label="Review and live portal"
              role={inspectorOpen && window.matchMedia("(min-width: 820px) and (max-width: 1179px)").matches ? "dialog" : "region"}
              aria-modal={inspectorOpen && window.matchMedia("(min-width: 820px) and (max-width: 1179px)").matches ? true : undefined}>
              {!(expanded && rightTab === "review") && <div className="code-resize" role="separator" aria-label="Resize inspector" aria-orientation="vertical"
                tabIndex={0} aria-valuemin={390} aria-valuemax={1000} aria-valuenow={width}
                onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={e => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(Math.max(390, Math.min(1000, window.innerWidth - e.clientX)));
                }}
                onKeyDown={e => {
                  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                  e.preventDefault();
                  setWidth(w => Math.max(390, Math.min(1000, w + (e.key === "ArrowLeft" ? 30 : -30))));
                }} />}
              <div className="code-topbar">
                <div className="code-row">
                  <button
                    type="button"
                    aria-pressed={rightTab === "review"} className={`code-file-chip${rightTab === "review" ? " is-active" : ""}`}
                    onClick={() => setRightTab("review")}
                  >
                    Changes
                  </button>
                  <button type="button" aria-pressed={rightTab === "findings"} className={`code-file-chip${rightTab === "findings" ? " is-active" : ""}`} onClick={() => setRightTab("findings")}>
                    Findings{findings.count ? " " + findings.count : ""}
                  </button>
                  <button
                    type="button"
                    aria-pressed={rightTab === "portal"} className={`code-file-chip${rightTab === "portal" ? " is-active" : ""}`}
                    onClick={() => setRightTab("portal")}
                  >
                    Live Portal
                  </button>
                </div>
                {activeThread?.repo_id && <PrPanel latestResponse={[...timeline].reverse().find(item => item.kind === "assistant")?.body} key={activeThread.id} thread={activeThread} diff={diff} onSendReview={sendPromptText} onCreated={refreshAll} />}
                {rightTab === "review" && <button type="button" className="code-mini-btn code-expand" onClick={() => setExpanded(v => !v)}
                  aria-label={expanded ? "Restore review panel" : "Expand review panel"} title={expanded ? "Restore review panel" : "Expand review panel"}>
                  <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                    <path d={expanded ? "M2 7h5V2m6 16v-5h5M7 7 2 2m11 11 5 5" : "M2 8V2h6m4 16h6v-6M2 2l6 6m10 10-6-6"} />
                  </svg>
                </button>}
                <button type="button" className="code-mini-btn code-inspector-close" aria-label="Close review panel" onClick={closeInspector}>
                  <CodeIcon name="close" size={16} />
                </button>
              </div>
              {rightTab === "review" ? (
                <ReviewPanel reviewerInitial={me.user.email[0]} key={activeId} threadId={activeId ?? undefined} expanded={expanded} target={target} renderFinding={findings.render} findingKeys={findings.keys}
                  diff={diff}
                  loading={diffLoading}
                  error={diffError}
                  onRefresh={() => void handleRefreshDiff()}
                  onSendReview={(reviewPrompt) => sendPromptText(reviewPrompt)}
                />
              ) : rightTab === "findings" ? findings.panel : activeId ? (
                <PortalPanel threadId={activeId} onVisualComment={(note) => {
                  void sendPromptText(note).then((sent) => {
                    if (!sent) {
                      setPrompt((draft) => draft ? `${draft}\n\n${note}` : note);
                      setMobilePane("chat");
                    }
                  });
                }} />
              ) : (
                <div style={{ padding: 16, fontSize: 12.5, color: "var(--color-muted)" }}>
                  Select a thread to open its Portal.
                </div>
              )}
            </section>
          </>
        )}

        <nav className="code-mobile-bar" aria-label="Code navigation">
          <button
            type="button"
            className={`code-mobile-tab${view === "threads" && mobilePane === "threads" ? " is-active" : ""}`}
            onClick={() => {
              setInspectorOpen(false);
              setView("threads");
              setMobilePane("threads");
            }}
          >
            Threads
          </button>
          <button
            type="button"
            className={`code-mobile-tab${(view === "threads" && mobilePane === "chat") || view === "onboarding" ? " is-active" : ""}`}
            onClick={() => {
              setInspectorOpen(false);
              setView(threads.length ? "threads" : "onboarding");
              setMobilePane("chat");
            }}
          >
            {threads.length ? "Chat" : "Guide"}
          </button>
          <button
            type="button"
            className={`code-mobile-tab${view === "threads" && mobilePane === "inspector" ? " is-active" : ""}`}
            onClick={() => {
              setView("threads");
              openInspector();
            }}
          >
            Review
          </button>
          <button
            type="button"
            className={`code-mobile-tab${view === "settings" ? " is-active" : ""}`}
            onClick={() => { setInspectorOpen(false); setMobilePane("chat"); setView("settings"); }}
          >
            Settings
          </button>
        </nav>

        {showNewModal && (
          <div className="code-modal-backdrop" onClick={() => setShowNewModal(false)}>
            <div className="code-modal" ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="code-new-thread-title" onClick={(e) => e.stopPropagation()}>
              <h2 id="code-new-thread-title">New coding thread</h2>
              <p className="code-modal-description">Choose a workspace and model for your coding task.</p>
              <label className="code-field-label">
                Thread title <span>(optional, visible in history)</span>
                <input className="code-input" value={newTitle} maxLength={100} onChange={(e) => setNewTitle(e.target.value)} placeholder="e.g. Improve API tests" />
              </label>
              <div className="code-row">
                <button
                  type="button"
                  className={`code-file-chip${newMode === "agent37" ? " is-active" : ""}`}
                  onClick={() => setNewMode("agent37")}
                >
                  Cloud Sandbox
                </button>
                <button
                  type="button"
                  className={`code-file-chip${newMode === "local" ? " is-active" : ""}`}
                  onClick={() => {
                    setNewMode("local");
                    setNewEffort((effort) => ["low", "medium", "high", "off"].includes(effort) ? effort : "off");
                  }}
                >
                  Local Runner
                </button>
              </div>
              {repos.length > 0 && (
                <select
                  className="code-select"
                  value={newRepoId}
                  onChange={(e) => {
                    setNewRepoId(e.target.value);
                    if (e.target.value) setNewRepoSlug("");
                    const selected = repos.find((repo) => repo.id === e.target.value);
                    if (selected) setNewBranch(selected.default_branch || "main");
                  }}
                >
                  <option value="">Select saved repo (or enter below)</option>
                  {uniqueRepos(repos, newRepoId).map((r) => (
                    <option key={r.id} value={r.id}>{r.full_name} ({r.default_branch})</option>
                  ))}
                </select>
              )}
              <div className="code-row">
                <input
                  className="code-input"
                  placeholder="GitHub repo (owner/repo, optional)"
                  value={newRepoSlug}
                  onChange={(e) => {
                    setNewRepoSlug(e.target.value);
                    if (e.target.value) setNewRepoId("");
                    const saved = findSavedRepo(repos, e.target.value);
                    if (saved) setNewBranch(saved.default_branch || "main");
                  }}
                />
                <input
                  className="code-input"
                  style={{ maxWidth: 110 }}
                  placeholder="main"
                  value={newBranch}
                  onChange={(e) => setNewBranch(e.target.value)}
                />
              </div>
              {newMode === "agent37" && (
                <label className="code-field-label">
                  Cloud machine
                  <select className="code-select" value={newWeight} onChange={(e) => setNewWeight(Number(e.target.value))}>
                    {[1, 2, 4].filter((weight) => weight <= maxWeight).map((weight) => (
                      <option key={weight} value={weight}>
                        {weight * 2} vCPU · {weight * 4} GB RAM · {weight}× compute
                      </option>
                    ))}
                  </select>
                  <small>Machine size stays fixed while its disk is retained.</small>
                </label>
              )}
              {newMode === "agent37" && (
                <label className="code-file-chip">
                  <input type="checkbox" checked={temporaryWorkspace} onChange={(e) => setTemporaryWorkspace(e.target.checked)} />
                  Delete cloud disk after {retentionHours} hours asleep
                </label>
              )}
              {newMode === "agent37" && temporaryWorkspace && (
                <small>Temporary workspaces permanently lose uncommitted files when the disk expires. Save changes to your repository first.</small>
              )}
              <ModelPicker
                value={{ provider: newProvider, model: newModel, effort: newEffort }}
                providers={providers}
                cloud={newMode === "agent37"}
                onChange={({ provider, model, effort }) => {
                  setNewProvider(provider);
                  setNewModel(model);
                  setNewEffort(effort);
                }}
              />
              <textarea
                className="code-textarea"
                placeholder="Initial task prompt (optional)"
                value={newPrompt}
                onChange={(e) => setNewPrompt(e.target.value)}
              />
              <div className="code-row" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="code-btn" onClick={() => setShowNewModal(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="code-btn primary"
                  disabled={creating || !newModel.trim()}
                  onClick={() => void handleCreateThread()}
                >
                  {creating ? "Starting..." : "Start thread"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
