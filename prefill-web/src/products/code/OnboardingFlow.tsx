import { RepoPicker } from "./RepoPicker";
import { useState } from "react";
import { codeApi, type ProviderRow, type RepoRow, type ThreadRow } from "./api";
import { defaultModelForProvider, MODEL_PROVIDERS, ModelPicker, type ModelSelection } from "./ModelPicker";
import { validRepoName, cleanRepoName, findSavedRepo, newLocalRepoId } from "./repoNames";
export { defaultModelForProvider } from "./ModelPicker";

const STARTER_PROMPTS = [
  "Explore this repository and summarize its architecture and test setup",
  "Run the test suite, find any failing tests, and fix the root cause",
  "Review recent changes for edge cases and propose a clean refactor",
];

export function OnboardingFlow({
  providers,
  repos,
  onProviderSaved,
  onRepoSaved,
  onThreadStarted,
}: {
  providers: ProviderRow[];
  repos: RepoRow[];
  onRepoSaved: (repo: RepoRow) => void;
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

  const [repoSlug, setRepoSlug] = useState(repos[0]?.full_name ?? "");
  const [branch, setBranch] = useState(repos[0]?.default_branch || "main");
  const [selection, setSelection] = useState<ModelSelection>(() => ({
    provider: defaultProv,
    model: modelProviders.find((p) => p.provider === defaultProv)?.default_model || defaultModelForProvider(defaultProv),
    effort: "off",
  }));
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("");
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
      setSelection({ provider, model: defaultModelForProvider(provider), effort: "off" });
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

  async function startFirstThread() {
    setLaunching(true);
    setErr(null);
    try {
      let repoId: string | null = findSavedRepo(repos, repoSlug)?.id ?? null;
      if (!repoId && cleanRepoName(repoSlug).includes("/")) {
        const saved = await codeApi.upsertRepo({
          github_repo_id: newLocalRepoId(),
          full_name: cleanRepoName(repoSlug),
          default_branch: branch.trim() || "main",
        });
        onRepoSaved(saved);
        repoId = saved.id;
      }
      const thread = await codeApi.createThread({
        title: title.trim() || undefined,
        repo_id: repoId,
        base_branch: branch.trim() || "main",
        runner_mode: "agent37",
        provider: selection.provider,
        model: selection.model.trim() || defaultModelForProvider(selection.provider),
        reasoning_effort: selection.effort,
      });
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
        <h1>Delegate coding tasks in the cloud.</h1>
        <p>
          Bring your own provider or AI gateway key (OpenRouter, Vercel AI Gateway, Cloudflare AI Gateway, Anthropic, OpenAI) with 0% markup. Run asynchronously in isolated cloud sandboxes.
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
            Choose a repository and branch
          </span>
        </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="code-row">
              <RepoPicker repos={repos} value={repoSlug} onChange={(name, repo) => {
                setRepoSlug(name);
                if (repo) setBranch(repo.default_branch || "main");
              }} />
              <input
                className="code-input"
                style={{ maxWidth: 110 }}
                placeholder="main"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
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
      </section>

      <section className="code-step">
        <div className="code-step-head">
          <span className="code-step-title">
            <span className="code-step-num">3</span>
            Launch your first thread
          </span>
        </div>
        <ModelPicker value={selection} onChange={setSelection} providers={providers} savedOnly />
        <label className="code-field-label">
          Thread title <span>(optional)</span>
          <input className="code-input" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} placeholder="Auto-generated from your first prompt" />
        </label>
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
            disabled={launching || !selection.model.trim() || (!!repoSlug.trim() && !validRepoName(repoSlug))}
            onClick={() => void startFirstThread()}
          >
            {launching ? "Creating thread..." : "Start thread"}
          </button>
        </div>
      </section>
    </main>
  );
}
