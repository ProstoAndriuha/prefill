export interface ThreadRow {
  id: string;
  repo_id: string | null;
  title: string;
  base_branch: string;
  branch_name: string | null;
  runner_mode: "agent37" | "local";
  sandbox_state: string;
  compute_weight: number | null;
  has_cloud_disk?: boolean;
  compute_expires_at: string | null;
  compute_auto_delete: boolean;
  runner_id: string | null;
  agent_state: string;
  provider: string;
  model: string;
  reasoning_effort: string;
  permission_mode: string;
  pr_url: string | null;
  pr_number: number | null;
  total_input_tok: number;
  total_output_tok: number;
  total_cache_tok: number;
  sandbox_active_s: number;
  last_active_at: string;
  created_at: string;
  updated_at: string;
}

export interface ProviderRow {
  id: string;
  provider: string;
  label: string;
  base_url: string | null;
  default_model: string | null;
  is_default: boolean;
}

export interface RepoRow {
  id: string;
  github_repo_id: number;
  full_name: string;
  default_branch: string;
  private: boolean;
  setup_script: string | null;
}

export interface UsageSummary {
  balance_micros: number;
  total_input_tok: number;
  total_output_tok: number;
  total_cache_tok: number;
  sandbox_active_s: number;
}

export interface GitDiffResult {
  images?: Record<string, string>;
  base: string | null;
  diff: string;
  files: { status: string; path: string }[];
}

export interface PrDraft {
  title: string;
  body: string;
  draft: boolean;
}

export interface PrStatus {
  draft: Partial<PrDraft>;
  url: string | null;
  number: number | null;
  status: { state: string; merged: boolean; draft: boolean; title: string } | null;
  checks: { id: number; name: string; status: string; conclusion: string | null; html_url: string | null }[];
  comments: { id: number; body: string; path: string; line: number | null; original_line: number | null; html_url: string; user: { login: string } }[];
  remote_error: string | null;
  checked_at: string | null;
}

export interface PortalInfo {
  port: number;
  url: string;
  upstream: string | null;
  health?: string;
  service_type?: string;
}

export interface PortalsResponse {
  scripts?: { name: string; manager: string }[];
  preview_url: string | null;
  portals: PortalInfo[];
}

export interface StreamEvent {
  seq: number;
  kind: string;
  payload: Record<string, unknown>;
}

export interface ThreadEventPage {
  events: StreamEvent[];
  has_more: boolean;
  next_before_seq: number | null;
  last_seq: number;
}

const API_BASE = "/code/api";

export type RequestTiming = (phase: "headers" | "body" | "parsed") => void;

async function req<T>(path: string, init?: RequestInit, timing?: RequestTiming): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  timing?.("headers");
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  if (timing) {
    const body = await res.text();
    timing("body");
    const result = JSON.parse(body) as T;
    timing("parsed");
    return result;
  }
  return res.json() as Promise<T>;
}

export type GitHubRepo = Pick<RepoRow, "github_repo_id" | "full_name" | "default_branch" | "private">;

export const codeApi = {
  githubStatus: () => req<{configured: boolean; connected: boolean; install_url: string}>("/github/status"),
  githubConnectUrl: API_BASE + "/github/connect",
  githubDisconnect: () => req<void>("/github/disconnect", { method: "POST" }),
  githubRepos: () => req<GitHubRepo[]>("/github/repositories"),
  listThreads: (before?: { updated_at: string; id: string }, repoId?: string) => {
    const query = new URLSearchParams({ limit: "200" });
    if (repoId) query.set("repo_id", repoId);
    if (before) {
      query.set("before", before.updated_at);
      query.set("before_id", before.id);
    }
    return req<ThreadRow[]>(`/threads?${query}`);
  },
  createThread: (body: {
    title?: string;
    repo_id?: string | null;
    base_branch?: string;
    runner_mode?: "agent37";
    provider?: string;
    model?: string;
    reasoning_effort?: string;
    compute_weight?: number;
    compute_auto_delete?: boolean;
  }) => req<ThreadRow>("/threads", { method: "POST", body: JSON.stringify(body) }),
  setCleanup: (id: string, enabled: boolean) => req<ThreadRow>(`/threads/${id}/cleanup`, {
    method: "PATCH", body: JSON.stringify({ enabled }),
  }),
  getThread: (id: string) => req<ThreadRow>(`/threads/${id}`),
  renameThread: (id: string, title: string) => req<void>(`/threads/${id}`, {
    method: "PATCH", body: JSON.stringify({ title }),
  }),
  deleteThread: (id: string) => req<void>(`/threads/${id}`, { method: "DELETE" }),
  compute: () => req<{ retained_disks: number; limits: { retained_disks: number; max_weight: number; hours_monthly: number; retention_hours: number }; overage_enabled: boolean }>("/compute"),
  wakeThread: (id: string) =>
    req<{ sandbox_id: string; sandbox_state: string }>(`/threads/${id}/wake`, { method: "POST" }),
  threadReady: (id: string) => req<{ ready: boolean }>(`/threads/${id}/ready`),
  getDiff: (id: string) => req<GitDiffResult>(`/threads/${id}/diff`),
  getPortals: (id: string, scripts = true) => req<PortalsResponse>(`/threads/${id}/portals${scripts ? "" : "?scripts=false"}`),
  getPr: (id: string) => req<PrStatus>(`/threads/${id}/pr`),
  savePrDraft: (id: string, body: PrDraft) => req<PrDraft>(`/threads/${id}/pr`, { method: "PUT", body: JSON.stringify(body) }),
  createPr: (id: string, body: { title: string; body?: string; commit_message?: string; draft?: boolean }) =>
    req<{ pr_url: string | null; pr_number?: number | null }>(`/threads/${id}/pr`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listProviders: () => req<ProviderRow[]>("/providers"),
  upsertProvider: (body: {
    provider: string;
    api_key: string;
    label?: string;
    base_url?: string;
    default_model?: string;
    is_default?: boolean;
  }) => req<ProviderRow>("/providers", { method: "POST", body: JSON.stringify(body) }),
  deleteProvider: (id: string) => req<void>(`/providers/${id}`, { method: "DELETE" }),
  listRepos: () => req<RepoRow[]>("/repos"),
  deleteRepo: (id: string) => req<void>(`/repos/${id}`, { method: "DELETE" }),
  upsertRepo: (body: {
    github_repo_id: number;
    full_name: string;
    default_branch?: string;
    private?: boolean;
    setup_script?: string;
  }) => req<RepoRow>("/repos", { method: "POST", body: JSON.stringify(body) }),
  getUsage: () => req<UsageSummary>("/usage"),
  threadEvents: (id: string, beforeSeq?: number, signal?: AbortSignal, timing?: RequestTiming, priority: RequestPriority = "auto") => {
    const query = new URLSearchParams({ limit: beforeSeq === undefined ? "32" : "100" });
    if (beforeSeq !== undefined) query.set("before_seq", String(beforeSeq));
    return req<ThreadEventPage>(`/threads/${id}/events?${query}`, { signal, priority }, timing);
  },
  threadStreamUrl: (id: string, afterSeq: number) => `${API_BASE}/threads/${id}/stream?after_seq=${afterSeq}`,
  threadCommand: (id: string, cmd: Record<string, unknown>) =>
    req<{ event?: StreamEvent }>(`/threads/${id}/commands`, { method: "POST", body: JSON.stringify(cmd) }),
};
