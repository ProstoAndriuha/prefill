import { useEffect, useId, useState } from "react";
import { codeApi, type RepoRow, type GitHubRepo } from "./api";
import { repoKey } from "./repoNames";

export function RepoPicker({ repos, value, onChange }: {
  repos: RepoRow[];
  value: string;
  onChange: (name: string, repo?: GitHubRepo) => void;
}) {
  const listId = useId();
  const [remote, setRemote] = useState<GitHubRepo[]>([]);
  const [link, setLink] = useState("");
  const [connected, setConnected] = useState(false);
  const [message, setMessage] = useState("");
  const [revision, refresh] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setMessage("");
      try {
        const status = await codeApi.githubStatus();
        if (cancelled || status.configured === false) return;
        setConnected(status.connected);
        if (!status.connected) {
          setRemote([]);
          setLink(codeApi.githubConnectUrl);
          return;
        }
        setLink(status.install_url);
        setMessage("Loading GitHub repositories…");
        const items = await codeApi.githubRepos();
        if (cancelled) return;
        setRemote(items);
        setMessage(items.length ? "" : "Grant the app access to repositories on GitHub.");
      } catch (error) {
        if (!cancelled) setMessage(error instanceof Error ? error.message : "GitHub unavailable");
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [revision]);

  async function disconnect() {
    if (!window.confirm("Disconnect GitHub from Code? Private repositories may become unavailable.")) return;
    try {
      await codeApi.githubDisconnect();
      setRemote([]);
      setConnected(false);
      setLink(codeApi.githubConnectUrl);
      refresh(n => n + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not disconnect GitHub");
    }
  }

  const choices = new Map<string, GitHubRepo>();
  for (const repo of [...repos, ...remote]) choices.set(repoKey(repo.full_name), repo);
  return (
    <div style={{ flex: "1 1 190px", minWidth: 0 }}>
      <input className="code-input" style={{ width: "100%", boxSizing: "border-box" }}
        list={listId} autoComplete="off" aria-label="GitHub repository"
        placeholder="Search or enter owner/repo" value={value}
        onChange={({ target }) => onChange(target.value, choices.get(repoKey(target.value)))} />
      <datalist id={listId}>
        {[...choices.values()].map(repo => (
          <option key={repo.full_name} value={repo.full_name}>
            {repo.default_branch}{repo.private ? " · Private" : ""}
          </option>
        ))}
      </datalist>
      <div className="code-row" style={{ fontSize: 12, marginTop: 4 }}>
        {link && <a href={link} target="_blank" rel="noopener noreferrer"
          onClick={() => window.addEventListener("focus", () => refresh(n => n + 1), { once: true })}>
          {connected ? "Manage GitHub access" : "Connect GitHub"}
        </a>}
        {(link || message) && <button type="button" className="code-btn" onClick={() => refresh(n => n + 1)}>Refresh</button>}
        {connected && <button type="button" className="code-btn" onClick={disconnect}>Disconnect</button>}
        {message && <span role="status">{message}</span>}
      </div>
    </div>
  );
}
