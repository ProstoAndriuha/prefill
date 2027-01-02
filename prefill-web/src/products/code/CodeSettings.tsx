import { beginThemeChange } from "../../shared/motion";
import { MotionSetting } from "../../shared/MotionSetting";
import { RepoPicker } from "./RepoPicker";
import { AppMenuButton } from "../../../../prefill-notes/apps/notes-web/src/AppRail";
import { SuiteWordmark } from "../../SuiteWordmark";
import { codeApi } from "./api";
import { MODEL_PROVIDERS } from "./ModelPicker";
import { validRepoName, cleanRepoName, findSavedRepo, newLocalRepoId, uniqueRepos } from "./repoNames";
import "./code.css";
import { THEME_OPTIONS } from "./code-app-tools";
export function CodeSettings({ c }: { c: ReturnType<typeof import("./useCodeController").useCodeController> }) {
 const {
    theme,
    setTheme,
    sidebarCollapsed,
    setSidebarCollapsed,
    repos,
    providers,
    usage,
    error,
    setError,
    newKeyProvider,
    setNewKeyProvider,
    newKeyValue,
    setNewKeyValue,
    newKeyBaseUrl,
    setNewKeyBaseUrl,
    repoInput,
    setRepoInput,
    repoSetupInput,
    setRepoSetupInput,
    refreshSettings,
    openDiskRecovery,
  } = c;
 return (<main className="code-settings-pane">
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
              <MotionSetting />
              <div className="code-row">
                {THEME_OPTIONS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`code-file-chip${theme === t ? " is-active" : ""}`}
                    onClick={() => { beginThemeChange(); setTheme(t); }}
                  >
                    {t === "latte" ? "Catppuccin Latte" : t}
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
              <h3>Cloud workspaces</h3>
              <button type="button" className="code-btn" onClick={() => void openDiskRecovery()}>Manage cloud workspaces</button>
            </section>
            <section className="code-section">
              <h3>GitHub Repositories</h3>
              <div className="code-row" style={{ marginBottom: 12 }}>
                <RepoPicker repos={repos} value={repoInput} onChange={setRepoInput} />
                <input
                  className="code-input"
                  placeholder="Optional setup script (e.g. pnpm install)"
                  value={repoSetupInput}
                  onChange={(e) => setRepoSetupInput(e.target.value)}
                />
                <button
                  type="button"
                  className="code-btn primary"
                  disabled={!validRepoName(repoInput)}
                  onClick={async () => {
                    setError(null);
                    try {
                      const name = cleanRepoName(repoInput);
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
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not save repository");
                    }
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
          </main>);
}
