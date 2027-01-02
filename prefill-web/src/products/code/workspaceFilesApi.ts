export interface WorkspaceEntry { path: string; directory: boolean; status: string | null }
type Request = {action: "list"; query?: string} | {action: "read"; path: string} |
  {action: "save"; path: string; content: string; expected: string};

async function request<T>(threadId: string, body: Request): Promise<T> {
  const response = await fetch("/code/api/threads/" + encodeURIComponent(threadId) + "/workspace-files", {
    method: "POST", credentials: "include", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({})) as {error?: string};
    throw new Error(error.error || "Workspace request failed (" + response.status + ")");
  }
  const data = await response.json() as T & {error?: string};
  if (data && typeof data === "object" && data.error) throw new Error(data.error);
  return data;
}
export const workspaceFiles = {
  list: (threadId: string, query = "") => request<WorkspaceEntry[]>(threadId, {action: "list", query}),
  read: (threadId: string, path: string) => request<{content: string}>(threadId, {action: "read", path}),
  save: (threadId: string, path: string, content: string, expected: string) =>
    request<{ok: boolean}>(threadId, {action: "save", path, content, expected}),
};
export async function searchFiles(threadId: string, query: string): Promise<string[]> {
  return (await workspaceFiles.list(threadId, query)).filter(e => !e.directory).map(e => e.path);
}
