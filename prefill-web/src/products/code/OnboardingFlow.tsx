import { useState } from "react";
import { codeApi, type ProviderRow, type RepoRow, type ThreadRow } from "./api";

const STARTER_PROMPTS = [
  "Explore this repository and summarize its architecture and test setup",
  "Run the test suite, find any failing tests, and fix the root cause",
  "Review recent changes for edge cases and propose a clean refactor",
];

export function OnboardingFlow({
  providers,
  repos,
  onProviderSaved,
  onThreadStarted,
}: {
  providers: ProviderRow[];
  repos: RepoRow[];
  onProviderSaved: () => Promise<void>;
  onThreadStarted: (thread: ThreadRow, initialPrompt: string) => void;
}) {
  const [provider, setProvider] = useState(providers[0]?.provider ?? "anthropic");
  const [apiKey, setApiKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);

  const [mode, setMode] = useState<"agent37" | "local">("agent37");
  const [repoSlug, setRepoSlug] = useState(repos[0]?.full_name ?? "");
  const [branch, setBranch] = useState("main");
  const [model, setModel] = useState("claude-sonnet-4-5");
  const [prompt, setPrompt] = useState("");
  const [localToken, setLocalToken] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const hasKey = providers.length > 0;

  async function saveKey() {
    if (!apiKey.trim()) return;
    setSavingKey(true);
    setErr(null);
    try {
      await codeApi.upsertProvider({ provider, api_key: apiKey.trim(), is_default: true });
      setApiKey("");
      await onProviderSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save API key");
    } finally {
      setSavingKey(false);
    }
  }

  async function generateRunner() {
    setErr(null);
    try {
      const res = await codeApi.createRunner("my-laptop");
      setLocalToken(res.token);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to create runner token");
    }
  }

  async function startFirstThread() {
    setLaunching(true);
    setErr(null);
    try {
      let repoId: string | null = repos.find((r) => r.full_name === repoSlug.trim())?.id ?? null;
      if (!repoId && repoSlug.trim().includes("/")) {
        const saved = await codeApi.upsertRepo({
          github_repo_id: Math.floor(Date.now() / 1000),
          full_name: repoSlug.trim(),
          default_branch: branch.trim() || "main",
        });
        repoId = saved.id;
      }
      const chosenProvider = providers[0]?.provider ?? provider;
      const thread = await codeApi.createThread({
        title: prompt.trim().slice(0, 64) || repoSlug.trim() || "First coding thread",
        repo_id: repoId,
        base_branch: branch.trim() || "main",
        runner_mode: mode,
        provider: chosenProvider,
        model: model.trim() || "claude-sonnet-4-5",
      });
      if (mode === "agent37") {
        await codeApi.wakeThread(thread.id);
      }
      onThreadStarted(thread, prompt.trim());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to launch thread");
    } finally {
      setLaunching(false);
    }
  }

  return (
    <main className="code-onboarding">
      <div className="code-onboarding-hero">
        <div className="code-label">Getting Started · Prefill Code</div>
        <h1>Delegate coding tasks to ruy in the cloud or locally.</h1>
        <p>
          Bring your own model API key with 0% markup. Run tasks asynchronously inside isolated Agent37 cloud sandboxes, or connect your own machine with <code className="code-inline">ruy runner</code>.
        </p>
      </div>

      {err && <div className="code-card approval" style={{ marginBottom: 16 }}>{err}</div>}

      <section className={`code-step${hasKey ? " is-done" : ""}`}>
        <div className="code-step-head">
          <span className="code-step-title">
            <span className="code-step-num">{hasKey ? "✓" : "1"}</span>
            Connect a model provider (BYOK)
          </span>
          {hasKey && (
            <span className="code-pill">{providers.map((p) => p.provider).join(", ")}</span>
          )}
        </div>
        <p className="code-step-desc">
          Encrypted at rest with AES-256-GCM. Keys never enter cloud sandboxes—requests stream through your zero-secrets proxy.
        </p>
        <div className="code-row">
          <select className="code-select" value={provider} onChange={(e) => setProvider(e.target.value)}>
            {["anthropic", "openai", "gemini", "openrouter", "deepseek", "xai", "opencode-go"].map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <input
            type="password"
            className="code-input"
            placeholder={hasKey ? "Add another provider key (optional)" : "Paste your API key (sk-...)"}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
          <button type="button" className="code-btn primary" disabled={savingKey || !apiKey.trim()} onClick={() => void saveKey()}>
            {savingKey ? "Saving..." : "Save Key"}
          </button>
        </div>
      </section>

      <section className="code-step">
        <div className="code-step-head">
          <span className="code-step-title">
            <span className="code-step-num">2</span>
            Choose execution environment
          </span>
        </div>
        <div className="code-row" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className={`code-file-chip${mode === "agent37" ? " is-active" : ""}`}
            onClick={() => setMode("agent37")}
          >
            Cloud Sandbox (Agent37)
          </button>
          <button
            type="button"
            className={`code-file-chip${mode === "local" ? " is-active" : ""}`}
            onClick={() => setMode("local")}
          >
            Local Machine (ruy runner)
          </button>
        </div>
        {mode === "agent37" ? (
          <div className="code-row">
            <input
              className="code-input"
              placeholder="GitHub repository (e.g. sahil0x01/prefill)"
              value={repoSlug}
              onChange={(e) => setRepoSlug(e.target.value)}
            />
            <input
              className="code-input"
              style={{ maxWidth: 120 }}
              placeholder="main"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
            />
            <input
              className="code-input"
              style={{ maxWidth: 190 }}
              placeholder="claude-sonnet-4-5"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
          </div>
        ) : (
          <div>
            <p className="code-step-desc">
              Run <code className="code-inline">ruy runner</code> on your laptop or server to execute threads on local repos for free.
            </p>
            {localToken ? (
              <div className="code-fence">
                <div className="code-fence-head">
                  <span>Run in your repo</span>
                  <button
                    type="button"
                    className="code-mini-btn"
                    onClick={() =>
                      void navigator.clipboard?.writeText(
                        `ruy runner --connect wss://${location.host}/code/api/ws/runner --token ${localToken} --thread-id <THREAD_ID>`,
                      )
                    }
                  >
                    Copy
                  </button>
                </div>
                <pre><code>{`ruy runner --connect wss://${location.host}/code/api/ws/runner --token ${localToken} --thread-id <THREAD_ID>`}</code></pre>
              </div>
            ) : (
              <button type="button" className="code-btn" onClick={() => void generateRunner()}>
                Generate Local Runner Token
              </button>
            )}
          </div>
        )}
      </section>

      <section className="code-step">
        <div className="code-step-head">
          <span className="code-step-title">
            <span className="code-step-num">3</span>
            Launch your first thread
          </span>
        </div>
        <div className="code-starter-grid">
          {STARTER_PROMPTS.map((starter) => (
            <button
              key={starter}
              type="button"
              className="code-mini-btn"
              onClick={() => setPrompt(starter)}
            >
              {starter}
            </button>
          ))}
        </div>
        <textarea
          className="code-textarea"
          placeholder="Describe a feature, bug fix, or refactor for ruy..."
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <div className="code-row" style={{ justifyContent: "space-between", marginTop: 12 }}>
          <span style={{ fontSize: 12, color: "var(--color-muted)" }}>
            {hasKey ? "Ready to launch." : "Tip: save a model key in Step 1 first."}
          </span>
          <button
            type="button"
            className="code-btn primary"
            disabled={launching}
            onClick={() => void startFirstThread()}
          >
            {launching ? "Starting sandbox..." : "Start Thread"}
          </button>
        </div>
      </section>
    </main>
  );
}
