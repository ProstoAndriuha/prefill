import test from "node:test";
import assert from "node:assert/strict";
import { searchFiles, workspaceFiles } from "./workspaceFilesApi.ts";

test("workspace API sends scoped actions and returns file paths", async () => {
  const original = globalThis.fetch;
  const requests: {url: string; body: unknown}[] = [];
  globalThis.fetch = async (url, init) => {
    requests.push({url: String(url), body: JSON.parse(String(init?.body))});
    return Response.json([{path:"src", directory:true, status:null}, {path:"src/a.ts", directory:false, status:" M"}]);
  };
  try {
    assert.deepEqual(await searchFiles("thread", "a.ts"), ["src/a.ts"]);
    assert.deepEqual(requests, [{url:"/code/api/threads/thread/workspace-files", body:{action:"list", query:"a.ts"}}]);
  } finally { globalThis.fetch = original; }
});
test("save sends expected content and surfaces conflict errors", async () => {
  const original = globalThis.fetch;
  let body: unknown;
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return Response.json({error:"File changed on disk. Reload before saving."});
  };
  try {
    await assert.rejects(workspaceFiles.save("thread", "src/a.ts", "new", "old"), /changed on disk/);
    assert.deepEqual(body, {action:"save", path:"src/a.ts", content:"new", expected:"old"});
  } finally { globalThis.fetch = original; }
});
