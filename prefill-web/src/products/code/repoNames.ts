import type { RepoRow } from "./api";

export function cleanRepoName(value: string): string {
  return value.trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, "")
    .replace(/^git@github\.com:/i, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
}

export function repoKey(value: string): string {
  return cleanRepoName(value).toLowerCase();
}

export function findSavedRepo(repos: RepoRow[], name: string): RepoRow | undefined {
  const key = repoKey(name);
  return key ? repos.find((repo) => repoKey(repo.full_name) === key) : undefined;
}

export function uniqueRepos(repos: RepoRow[], preferredId = ""): RepoRow[] {
  const unique = new Map<string, RepoRow>();
  for (const repo of repos) {
    const key = repoKey(repo.full_name);
    if (!unique.has(key) || repo.id === preferredId) unique.set(key, repo);
  }
  return Array.from(unique.values());
}

// Manually added repositories have no GitHub database ID.
export function newLocalRepoId(): number {
  const random = crypto.getRandomValues(new Uint32Array(1))[0] % 1000;
  return -(Date.now() * 1000 + random);
}

export function validRepoName(value: string): boolean {
  const name = cleanRepoName(value);
  const parts = name.split("/");
  return name.length <= 200 && parts.length === 2 &&
    parts.every(part => part !== "." && part !== ".." && /^[\w.-]+$/.test(part));
}
