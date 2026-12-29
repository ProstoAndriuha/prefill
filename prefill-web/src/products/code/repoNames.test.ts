import test from "node:test";
import assert from "node:assert/strict";
import { validRepoName, cleanRepoName, findSavedRepo, repoKey, uniqueRepos } from "./repoNames.ts";
import type { RepoRow } from "./api";

function repo(id: string, name: string, branch: string): RepoRow {
  return { id, full_name: name, default_branch: branch, github_repo_id: 1, private: false, setup_script: null };
}

test("normalizes GitHub URLs, SSH names, suffixes and casing", () => {
  assert.equal(cleanRepoName(" https://github.com/Octocat/Hello-World.git/ "), "Octocat/Hello-World");
  assert.equal(repoKey("git@github.com:Octocat/Hello-World.git"), "octocat/hello-world");
});

test("deduplicates while preserving the preferred selection and its branch", () => {
  const first = repo("one", "Octocat/Hello-World", "main");
  const selected = repo("two", "octocat/hello-world", "develop");
  const other = repo("three", "octocat/other", "main");
  assert.deepEqual(uniqueRepos([first, selected, other]), [first, other]);
  assert.deepEqual(uniqueRepos([first, selected, other], "two"), [selected, other]);
  assert.equal(findSavedRepo([first, selected], "https://github.com/OCTOCAT/hello-world.git")?.id, "one");
});

test("rejects incomplete search terms while accepting GitHub URLs", () => {
  for (const name of ["", "query", "owner/", "a/b/c", "a/..", "a/b c"]) assert.equal(validRepoName(name), false);
  assert.equal(validRepoName("https://github.com/org/a-repo.git"), true);
});
