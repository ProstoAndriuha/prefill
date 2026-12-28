import { useState } from "react";
import { codeApi, type ProviderRow, type RepoRow, type ThreadRow } from "./api";

const MODEL_PROVIDERS = [
  { id: "opencode-go", label: "OpenCode Go", defaultModel: "deepseek-v4.1-flash", needsUrl: false },
  { id: "openrouter", label: "OpenRouter (Gateway)", defaultModel: "anthropic/claude-sonnet-4.5", needsUrl: false },
  { id: "vercel", label: "Vercel AI Gateway", defaultModel: "anthropic/claude-sonnet-4.5", needsUrl: false },
  { id: "cloudflare", label: "Cloudflare AI Gateway", defaultModel: "openai/gpt-4.1", needsUrl: true },
  { id: "anthropic", label: "Anthropic", defaultModel: "claude-sonnet-4-5", needsUrl: false },
  { id: "openai", label: "OpenAI", defaultModel: "gpt-4.1", needsUrl: false },
  { id: "gemini", label: "Google Gemini", defaultModel: "gemini-2.5-pro", needsUrl: false },
  { id: "deepseek", label: "DeepSeek", defaultModel: "deepseek-chat", needsUrl: false },
  { id: "xai", label: "xAI", defaultModel: "grok-3", needsUrl: false },
  { id: "custom", label: "Custom OpenAI-Compatible", defaultModel: "gpt-4.1", needsUrl: true },
];

export function defaultModelForProvider(providerId: string): string {
  return MODEL_PROVIDERS.find((p) => p.id === providerId)?.defaultModel ?? "deepseek-v4.1-flash";
}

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
  const modelProviders = providers.filter((p) => p.provider !== "github");
  const hasGithubToken = providers.some((p) => p.provider === "github");

  const defaultProv = modelProviders.find((p) => p.is_default)?.provider ?? modelProviders[0]?.provider ?? "opencode-go";
  const [provider, setProvider] = useState(defaultProv);
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [savingKey, setSavingKey] = useState(false);

  const [ghToken, setGhToken] = useState("");
  const [savingGh, setSavingGh] = useState(false);

  const [mode, setMode] = useState<"agent37" | "local">("agent37");
  const [repoSlug, setRepoSlug] = useState(repos[0]?.full_name ?? "");
  const [branch, setBranch] = useState("main");
  const [model, setModel] = useState(() => defaultModelForProvider(defaultProv));
  const [prompt, setPrompt] = useState("");
  const [localToken, setLocalToken] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const hasKey = modelProviders.length > 0;
  const selectedMeta = MODEL_PROVIDERS.find((p) => p.id === provider);

  async function saveKey() {
    if (!apiKey.trim()) return;
    setSavingKey(true);
    setErr(null);
    try {
      await codeApi.upsertProvider({
        provider,
        api_key: apiKey.trim(),
        base_url: baseUrl.trim() || undefined,
        is_default: true,
      });
      setApiKey("");
      setBaseUrl("");
      await onProviderSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save API key");
    } finally {
      setSavingKey(false);
    }
  }

  async function saveGithubToken() {
    if (!ghToken.trim()) return;
    setSavingGh(true);
    setErr(null);
    try {
      await codeApi.upsertProvider({ provider: "github", api_key: ghToken.trim(), label: "pat" });
      setGhToken("");
      await onProviderSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save GitHub token");
    } finally {
      setSavingGh(false);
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
      const chosenProvider = modelProviders[0]?.provider ?? provider;
      const thread = await codeApi.createThread({
        title: prompt.trim().slice(0, 64) || repoSlug.trim() || "First coding thread",
        repo_id: repoId,
        base_branch: branch.trim() || "main",
        runner_mode: mode,
        provider: chosenProvider,
        model: model.trim() || defaultModelForProvider(chosenProvider),
      });
      onThreadStarted(thread, prompt.trim());
      if (mode === "agent37") {
        await codeApi.wakeThread(thread.id);
      }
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
          Bring your own provider or AI gateway key (OpenRouter, Vercel AI Gateway, Cloudflare AI Gateway, Anthropic, OpenAI) with 0% markup. Run asynchronously in isolated cloud sandboxes or on your own machine with <code className="code-inline">ruy runner</code>.
        </p>
      </div>

      {err && <div className="code-card approval" style={{ marginBottom: 16 }}>{err}</div>}

      <section className={`code-step${hasKey ? " is-done" : ""}`}>
        <div className="code-step-head">
          <span className="code-step-title">
            <span className="code-step-num">{hasKey ? "✓" : "1"}</span>
            Connect a model provider or AI gateway (BYOK)
          </span>
          {hasKey && (
            <span className="code-pill">{modelProviders.map((p) => p.provider).join(", ")}</span>
          )}
        </div>
        <p className="code-step-desc">
          Encrypted at rest with AES-256-GCM. Keys never enter cloud sandboxes—requests stream through your zero-secrets proxy.
        </p>
        <div className="code-row" style={{ marginBottom: selectedMeta?.needsUrl ? 8 : 0 }}>
          <select className="code-select" value={provider} onChange={(e) => setProvider(e.target.value)}>
            {MODEL_PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
          <input
            type="password"
            className="code-input"
            placeholder={hasKey ? "Add another key (optional)" : "Paste API / gateway key"}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
          <button type="button" className="code-btn primary" disabled={savingKey || !apiKey.trim()} onClick={() => void saveKey()}>
            {savingKey ? "Saving..." : "Save Key"}
          </button>
        </div>
        {selectedMeta?.needsUrl && (
          <input
            className="code-input"
            style={{ width: "100%" }}
            placeholder={
              provider === "cloudflare"
                ? "https://gateway.ai.cloudflare.com/v1/<account_id>/<gateway>/compat"
                : "https://your-gateway.example.com/v1"
            }
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        )}
      </section>

      <section className="code-step">
        <div className="code-step-head">
          <span className="code-step-title">
            <span className="code-step-num">2</span>
            Choose where ruy runs
          </span>
        </div>
        <div className="code-row" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className={`code-file-chip${mode === "agent37" ? " is-active" : ""}`}
            onClick={() => setMode("agent37")}
          >
            Cloud Sandbox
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
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="code-row">
              <input
                className="code-input"
                placeholder="GitHub repository (e.g. sahil0x01/prefill)"
                value={repoSlug}
                onChange={(e) => setRepoSlug(e.target.value)}
              />
              <input
                className="code-input"
                style={{ maxWidth: 110 }}
                placeholder="main"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              />
              <input
                className="code-input"
                style={{ maxWidth: 200 }}
                placeholder="model id"
                value={model}
                onChange={(e) => setModel(e.target.value)}
              />
            </div>
            <div className="code-row">
              <input
                type="password"
                className="code-input"
                placeholder={
                  hasGithubToken
                    ? "GitHub token connected (paste to replace)"
                    : "Optional: GitHub PAT (ghp_...) for private repos & PRs — public repos work without it"
                }
                value={ghToken}
                onChange={(e) => setGhToken(e.target.value)}
              />
              <button
                type="button"
                className="code-btn"
                disabled={savingGh || !ghToken.trim()}
                onClick={() => void saveGithubToken()}
              >
                {hasGithubToken ? "Update Token" : "Save GitHub Token"}
              </button>
            </div>
          </div>
        ) : (
          <div>
            <p className="code-step-desc">
              Run <code className="code-inline">ruy runner</code> on your laptop or server to work on local repos (private or public) with zero cloud setup.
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
            {hasKey ? "Ready to launch." : "Tip: save a model or gateway key in Step 1 first."}
          </span>
          <button
            type="button"
            className="code-btn primary"
            disabled={launching}
            onClick={() => void startFirstThread()}
          >
            {launching ? "Starting sandbox..." : "Start thread"}
          </button>
        </div>
      </section>
    </main>
  );
}
