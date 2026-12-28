import { useCallback, useEffect, useRef, useState } from "react";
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
import { MarkdownView } from "./MarkdownView";
import { defaultModelForProvider, OnboardingFlow } from "./OnboardingFlow";
import { PortalPanel } from "./PortalPanel";
import { ReviewPanel } from "./ReviewPanel";
import "./code.css";

function friendlyError(raw: string): string {
  if (raw.includes("runner_offline")) {
    return "Sandbox is still starting or sleeping — click Wake Sandbox (or start ruy runner locally) and try again.";
  }
  if (raw.includes("sandbox_create_failed") || raw.includes("sandbox_start_failed") || raw.includes("sandbox_exec_failed")) {
    return "Could not boot the cloud sandbox. Click Wake Sandbox to retry.";
  }
  if (raw.includes("provider_key_not_configured")) {
    return "No API key saved for this provider. Add one in Settings & keys.";
  }
  if (raw.includes("502")) {
    return "Cloud sandbox service returned a temporary gateway error. Click Wake Sandbox to retry.";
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
  kind: "assistant" | "tool" | "status";
  title?: string;
  body: string;
  status?: "running" | "ok" | "error";
}

function buildTimeline(events: StreamEvent[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const p = ev.payload;
    if (ev.kind === "tool_start") {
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
  return items;
}

export function CodeApp({ me, onOpenSecurity }: ShellProps) {
  const [theme, setTheme] = useState<ThemePref>(() => readStoredTheme());
  const [unauth, setUnauth] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<"threads" | "onboarding" | "settings">("threads");
  const [rightTab, setRightTab] = useState<"review" | "portal">("review");
  const [mobilePane, setMobilePane] = useState<"threads" | "chat" | "inspector">("chat");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("prefill-code-sidebar") === "collapsed";
    } catch {
      return false;
    }
  });

  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [repos, setRepos] = useState<RepoRow[]>([]);
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [runners, setRunners] = useState<RunnerRow[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [events, setEvents] = useState<StreamEvent[]>([]);
  const [sentPrompts, setSentPrompts] = useState<string[]>([]);
  const [liveText, setLiveText] = useState("");
  const [liveThinking, setLiveThinking] = useState("");
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const [prompt, setPrompt] = useState("");
  const [diff, setDiff] = useState<GitDiffResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wsState, setWsState] = useState<"connecting" | "open" | "reconnecting">("connecting");

  const [showNewModal, setShowNewModal] = useState(false);
  const [newMode, setNewMode] = useState<"agent37" | "local">("agent37");
  const [newRepoId, setNewRepoId] = useState("");
  const [newRepoSlug, setNewRepoSlug] = useState("");
  const [newBranch, setNewBranch] = useState("main");
  const [newProvider, setNewProvider] = useState("opencode-go");
  const [newModel, setNewModel] = useState("deepseek-v4.1-flash");
  const [newPrompt, setNewPrompt] = useState("");
  const [creating, setCreating] = useState(false);

  const [newKeyProvider, setNewKeyProvider] = useState("openrouter");
  const [newKeyValue, setNewKeyValue] = useState("");
  const [newKeyBaseUrl, setNewKeyBaseUrl] = useState("");
  const [newRunnerName, setNewRunnerName] = useState("");
  const [createdRunnerToken, setCreatedRunnerToken] = useState<string | null>(null);
  const [repoInput, setRepoInput] = useState("");
  const [repoSetupInput, setRepoSetupInput] = useState("");

  const wsRef = useRef<WebSocket | null>(null);
  const lastSeqRef = useRef<number>(0);
  const queuedPromptRef = useRef<string | null>(null);
  const activeThread = threads.find((t) => t.id === activeId) ?? null;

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
      setThreads(list);
      setRepos(repoList);
      setProviders(provList);
      const savedDefault = provList.find((p) => p.provider !== "github" && p.is_default)
        ?? provList.find((p) => p.provider !== "github");
      if (savedDefault) {
        setNewProvider(savedDefault.provider);
        setNewModel(savedDefault.default_model || defaultModelForProvider(savedDefault.provider));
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
    setEvents([]);
    setSentPrompts([]);
    setLiveText("");
    setLiveThinking("");
    setApproval(null);
    setDiff(null);
    lastSeqRef.current = 0;

    let cancelled = false;
    let retryMs = 1000;
    let timer: number | undefined;

    function connect() {
      if (cancelled || !activeId) return;
      setWsState((prev) => (prev === "open" ? "reconnecting" : "connecting"));
      const ws = new WebSocket(codeApi.threadWsUrl(activeId, lastSeqRef.current));
      wsRef.current = ws;
      ws.onopen = () => {
        retryMs = 1000;
        setWsState("open");
        if (queuedPromptRef.current) {
          const text = queuedPromptRef.current;
          queuedPromptRef.current = null;
          ws.send(JSON.stringify({ kind: "prompt", text }));
          setSentPrompts((prev) => [...prev, text]);
        }
      };
      ws.onmessage = (msg) => {
        try {
          const ev = JSON.parse(msg.data as string) as StreamEvent;
          if (ev.seq > lastSeqRef.current) lastSeqRef.current = ev.seq;
          if (ev.kind === "text_delta") {
            setLiveText((prev) => prev + String(ev.payload.text ?? ""));
            return;
          }
          if (ev.kind === "thinking_delta") {
            setLiveThinking((prev) => prev + String(ev.payload.text ?? ""));
            return;
          }
          if (ev.kind === "done") {
            setLiveText("");
            setLiveThinking("");
            void refreshAll();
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
        if (wsRef.current === ws) wsRef.current = null;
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
      if (timer !== undefined) window.clearTimeout(timer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [activeId, refreshAll]);

  const sendCmd = useCallback((cmd: Record<string, unknown>) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setError("Runner socket is not connected yet — wake sandbox or start `ruy runner`.");
      return;
    }
    setError(null);
    wsRef.current.send(JSON.stringify(cmd));
  }, []);

  const sendPromptText = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setSentPrompts((prev) => [...prev, clean]);
      sendCmd({ kind: "prompt", text: clean });
    },
    [sendCmd],
  );

  async function handleCreateThread() {
    setCreating(true);
    setError(null);
    try {
      let repoId: string | null = newRepoId || null;
      if (!repoId && newRepoSlug.trim().includes("/")) {
        const saved = await codeApi.upsertRepo({
          github_repo_id: Math.floor(Date.now() / 1000),
          full_name: newRepoSlug.trim(),
          default_branch: newBranch.trim() || "main",
        });
        repoId = saved.id;
      }
      const created = await codeApi.createThread({
        title: newPrompt.trim().slice(0, 60) || newRepoSlug.trim() || `Thread ${threads.length + 1}`,
        repo_id: repoId,
        base_branch: newBranch.trim() || "main",
        runner_mode: newMode,
        provider: newProvider,
        model: newModel,
      });
      if (newPrompt.trim()) queuedPromptRef.current = newPrompt.trim();
      setThreads((prev) => [created, ...prev]);
      setActiveId(created.id);
      setShowNewModal(false);
      setNewPrompt("");
      setView("threads");
      if (newMode === "agent37") {
        await codeApi.wakeThread(created.id);
        await refreshAll();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start thread");
    } finally {
      setCreating(false);
    }
  }

  async function handleRefreshDiff() {
    if (!activeId) return;
    try {
      setError(null);
      setDiff(await codeApi.getDiff(activeId));
    } catch (err) {
      setError(friendlyError(err instanceof Error ? err.message : "Could not load diff"));
    }
  }

  async function handleWake() {
    if (!activeId) return;
    try {
      setError(null);
      await codeApi.wakeThread(activeId);
      await refreshAll();
    } catch (err) {
      setError(friendlyError(err instanceof Error ? err.message : "Failed to wake sandbox"));
    }
  }

  async function handleOpenPr() {
    if (!activeThread) return;
    try {
      const res = await codeApi.createPr(activeThread.id, { title: activeThread.title });
      if (res.pr_url) window.open(res.pr_url, "_blank", "noopener,noreferrer");
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create PR");
    }
  }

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

  const timeline = buildTimeline(events);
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
        className={`code-shell${isWide ? " is-wide" : ""}${inspectorOpen ? " is-inspector-open" : ""}${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}
        data-pane={view === "onboarding" ? "onboarding" : view === "settings" ? "settings" : mobilePane}
      >
        <aside className="code-sidebar">
          <div className="code-sidebar-head">
            <SuiteWordmark product="code" />
            <div className="code-row" style={{ gap: 4 }}>
              <button
                type="button"
                className="code-mini-btn"
                title="Collapse sidebar (⌘B)"
                aria-label="Collapse sidebar"
                onClick={() => setSidebarCollapsed(true)}
              >
                ◧
              </button>
              <AppMenuButton />
            </div>
          </div>
          <div className="code-sidebar-actions">
            <button
              type="button"
              className="code-btn primary"
              style={{ flex: 1 }}
              onClick={() => setShowNewModal(true)}
            >
              + New thread
            </button>
            <button
              type="button"
              className="code-btn"
              onClick={() => setView("onboarding")}
              title="Setup guide"
            >
              Guide
            </button>
          </div>
          <div className="code-thread-list">
            {threads.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`code-thread-item${t.id === activeId && view === "threads" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveId(t.id);
                  setView("threads");
                  setMobilePane("chat");
                }}
              >
                <div className="code-thread-title">{t.title}</div>
                <div className="code-thread-meta">
                  <span className={`code-pill ${t.agent_state}`}>{t.agent_state}</span>
                  <span>{t.runner_mode === "agent37" ? "cloud" : "local"}</span>
                  {t.branch_name && <span>{t.branch_name}</span>}
                </div>
              </button>
            ))}
            {loaded && threads.length === 0 && (
              <div style={{ padding: "12px 10px", fontSize: 12.5, color: "var(--color-muted)" }}>
                No threads yet. Follow the setup guide to start your first one.
              </div>
            )}
          </div>
          <button
            type="button"
            className="suite-settings-entry"
            aria-current={view === "settings" ? "page" : undefined}
            onClick={() => setView("settings")}
          >
            Settings &amp; keys
          </button>
        </aside>

        {view === "onboarding" ? (
          <div className="code-main">
            {sidebarCollapsed && (
              <header className="code-topbar">
                <button type="button" className="code-mini-btn" title="Expand sidebar (⌘B)" onClick={() => setSidebarCollapsed(false)}>
                  ◧ Threads
                </button>
              </header>
            )}
            <OnboardingFlow
              providers={providers}
              repos={repos}
              onProviderSaved={refreshAll}
              onThreadStarted={(thread, initialPrompt) => {
                if (initialPrompt) queuedPromptRef.current = initialPrompt;
                setThreads((prev) => [thread, ...prev]);
                setActiveId(thread.id);
                setView("threads");
              }}
            />
          </div>
        ) : view === "settings" ? (
          <main className="code-settings-pane">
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
                  {[
                    ["openrouter", "OpenRouter"],
                    ["vercel", "Vercel AI Gateway"],
                    ["cloudflare", "Cloudflare AI Gateway"],
                    ["anthropic", "Anthropic"],
                    ["openai", "OpenAI"],
                    ["gemini", "Google Gemini"],
                    ["deepseek", "DeepSeek"],
                    ["xai", "xAI"],
                    ["opencode-go", "OpenCode Go"],
                    ["custom", "Custom OpenAI-Compatible"],
                    ["github", "GitHub Token (private repos & PRs)"],
                  ].map(([id, label]) => (
                    <option key={id} value={id}>{label}</option>
                  ))}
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
                    if (!repoInput.includes("/")) return;
                    await codeApi.upsertRepo({
                      github_repo_id: Math.floor(Date.now() / 1000),
                      full_name: repoInput.trim(),
                      setup_script: repoSetupInput.trim() || undefined,
                    });
                    setRepoInput("");
                    setRepoSetupInput("");
                    await refreshSettings();
                  }}
                >
                  Add Repo
                </button>
              </div>
              {repos.map((r) => (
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
                  {sidebarCollapsed && (
                    <button
                      type="button"
                      className="code-mini-btn"
                      title="Expand sidebar (⌘B)"
                      aria-label="Expand sidebar"
                      onClick={() => setSidebarCollapsed(false)}
                    >
                      ◧
                    </button>
                  )}
                  <AppMenuButton />
                  <strong>{activeThread?.title ?? "Select a thread"}</strong>
                  {activeThread && (
                    <span className="code-topbar-meta">
                      {activeThread.provider}/{activeThread.model} · {activeThread.sandbox_state}
                      {wsState === "reconnecting" ? " · reconnecting…" : ""}
                    </span>
                  )}
                </div>
                {activeThread && (
                  <div className="code-row">
                    <button
                      type="button"
                      className="code-btn code-tablet-toggle"
                      onClick={() => setInspectorOpen((o) => !o)}
                    >
                      {inspectorOpen ? "Hide Review" : "Review / Portal"}
                    </button>
                    {activeThread.runner_mode === "agent37" && (
                      <button type="button" className="code-btn" onClick={() => void handleWake()}>
                        Wake Sandbox
                      </button>
                    )}
                    <button type="button" className="code-btn" onClick={() => sendCmd({ kind: "rewind", steps: 1 })}>
                      Rewind
                    </button>
                    <button type="button" className="code-btn" onClick={() => sendCmd({ kind: "cancel" })}>
                      Stop
                    </button>
                    <button type="button" className="code-btn primary" onClick={() => void handleOpenPr()}>
                      {activeThread.pr_url ? "View PR" : "Open PR"}
                    </button>
                  </div>
                )}
              </header>

              <div className="code-stream">
                {error && <div className="code-card approval">{error}</div>}
                {sentPrompts.map((p, i) => (
                  <div key={`u-${i}`} className="code-card user">
                    <div className="code-label">You</div>
                    {p}
                  </div>
                ))}
                {timeline.map((item) =>
                  item.kind === "tool" ? (
                    <details key={item.id} className="code-card tool" open={item.status === "running"}>
                      <summary className="code-tool-summary">
                        <span>{item.title}</span>
                        <span className={`code-pill ${item.status === "running" ? "running" : ""}`}>
                          {item.status}
                        </span>
                      </summary>
                      {item.body && <pre className="code-tool-body">{item.body}</pre>}
                    </details>
                  ) : item.kind === "assistant" ? (
                    <div key={item.id} className="code-card">
                      <div className="code-label">ruy</div>
                      <MarkdownView text={item.body} />
                    </div>
                  ) : (
                    <div key={item.id} className="code-card approval">
                      <strong>{item.title}</strong>: {item.body}
                    </div>
                  ),
                )}
                {liveThinking && (
                  <details className="code-card tool">
                    <summary className="code-tool-summary">Thinking...</summary>
                    <pre className="code-tool-body">{liveThinking}</pre>
                  </details>
                )}
                {liveText && (
                  <div className="code-card">
                    <div className="code-label">ruy</div>
                    <MarkdownView text={liveText} />
                  </div>
                )}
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
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!prompt.trim()) return;
                  sendPromptText(prompt);
                  setPrompt("");
                }}
              >
                <input
                  className="code-input"
                  placeholder="Ask ruy to implement a feature, fix a bug, or run tests..."
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
                <button type="submit" className="code-btn primary">Send</button>
              </form>
            </main>

            <section className="code-diff-pane">
              <div className="code-topbar">
                <div className="code-row">
                  <button
                    type="button"
                    className={`code-file-chip${rightTab === "review" ? " is-active" : ""}`}
                    onClick={() => setRightTab("review")}
                  >
                    Review
                  </button>
                  <button
                    type="button"
                    className={`code-file-chip${rightTab === "portal" ? " is-active" : ""}`}
                    onClick={() => setRightTab("portal")}
                  >
                    Live Portal
                  </button>
                </div>
              </div>
              {rightTab === "review" ? (
                <ReviewPanel
                  diff={diff}
                  onRefresh={() => void handleRefreshDiff()}
                  onSendReview={(reviewPrompt) => sendPromptText(reviewPrompt)}
                />
              ) : activeId ? (
                <PortalPanel threadId={activeId} onVisualComment={(note) => sendPromptText(note)} />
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
              setMobilePane("inspector");
            }}
          >
            Review
          </button>
          <button
            type="button"
            className={`code-mobile-tab${view === "settings" ? " is-active" : ""}`}
            onClick={() => setView("settings")}
          >
            Settings
          </button>
        </nav>

        {showNewModal && (
          <div className="code-modal-backdrop" onClick={() => setShowNewModal(false)}>
            <div className="code-modal" onClick={(e) => e.stopPropagation()}>
              <div className="code-label" style={{ marginBottom: 0 }}>New coding thread</div>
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
                  onClick={() => setNewMode("local")}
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
                  }}
                >
                  <option value="">Select saved repo (or enter below)</option>
                  {repos.map((r) => (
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
              <div className="code-row">
                <select
                  className="code-select"
                  value={newProvider}
                  onChange={(e) => {
                    const p = e.target.value;
                    setNewProvider(p);
                    setNewModel(defaultModelForProvider(p));
                  }}
                >
                  {["opencode-go", "openrouter", "vercel", "cloudflare", "anthropic", "openai", "gemini", "deepseek", "xai", "custom"].map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
                <input
                  className="code-input"
                  placeholder="Model name"
                  value={newModel}
                  onChange={(e) => setNewModel(e.target.value)}
                />
              </div>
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
                  disabled={creating}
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
