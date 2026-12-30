import assert from "node:assert/strict";
import { test } from "node:test";
import { collectDescendants, confirmBulkTrash, confirmRecursiveTrash, planBulkTrash, planRecursiveRestore, planRecursiveTrash } from "./trash.ts";

const folder = { id: "folder", data: { type: "folder" } };
const child = { id: "child", data: { type: "file", parent: "folder" } };
const file = { id: "file", data: { type: "file" } };
const empty = { id: "empty", data: { type: "folder" } };

test("keeps a nonempty folder out of a mixed Trash selection", () => {
  assert.deepEqual(planBulkTrash([folder, child, file], [folder, file]), {
    eligible: [file],
    blocked: [folder],
  });
});

test("a folder is still blocked when its contents are also selected", () => {
  assert.deepEqual(planBulkTrash([folder, child], [folder, child]), {
    eligible: [child],
    blocked: [folder],
  });
});

test("leaves nothing eligible when only a nonempty folder is selected", () => {
  assert.deepEqual(planBulkTrash([folder, child], [folder]), {
    eligible: [],
    blocked: [folder],
  });
});

test("allows empty folders and folders containing only trashed items", () => {
  const trashed = { ...child, data: { ...child.data, driveTrash: 1 } };
  assert.deepEqual(planBulkTrash([folder, empty, trashed], [folder, empty]), {
    eligible: [folder, empty],
    blocked: [],
  });
});

test("bulk confirmation groups shared references and cancellation writes nothing", async () => {
  const writes: string[] = [];
  const document = { app: "docs", id: "plan", name: "Project plan" };
  await confirmBulkTrash(["diagram", "photo", "unreferenced"], "“Work folder”", (name) => ({
    name, references: name === "unreferenced" ? [] : [document],
  }), async (message) => {
    assert.equal(message, "Move 3 items to Trash everywhere?\n\nUsed in:\n• Project plan (diagram, photo)\n\nNonempty folders will stay selected: “Work folder”.");
    return false;
  }, async (name) => { writes.push(name); });
  assert.deepEqual(writes, []);
});

test("bulk confirmation stays compact for files with no references", async () => {
  const writes: string[] = [];
  await confirmBulkTrash(["photo"], "", (name) => ({ name, references: [] }), async (message) => {
    assert.equal(message, "Move 1 item to Trash everywhere?");
    return true;
  }, async (name) => { writes.push(name); });
  assert.deepEqual(writes, ["photo"]);
});

test("counts same-named files separately for each linked document", async () => {
  const plan = { app: "docs", id: "1", name: "Plan" };
  const budget = { app: "sheets", id: "1", name: "Budget" };
  const writes: string[] = [];
  await confirmBulkTrash(["first", "second"], "", (id) => ({
    name: "photo.jpg", references: id === "first" ? [plan, budget] : [plan],
  }), async (message) => {
    assert.equal(message, "Move 2 items to Trash everywhere?\n\nUsed in:\n• Plan (photo.jpg ×2)\n• Budget (photo.jpg)");
    return true;
  }, async (id) => { writes.push(id); });
  assert.deepEqual(writes, ["first", "second"]);
});

test("collectDescendants walks nested folders and guards against cycles", () => {
  const a = { id: "a", data: { type: "folder", parent: "c" } };
  const b = { id: "b", data: { type: "folder", parent: "a" } };
  const c = { id: "c", data: { type: "folder", parent: "b" } };
  const leaf = { id: "leaf", data: { type: "file", parent: "b" } };
  const got = collectDescendants([a, b, c, leaf], "a").map((i) => i.id).sort();
  assert.deepEqual(got, ["b", "c", "leaf"]);
});

test("planRecursiveTrash includes nested untrashed descendants without duplicates", () => {
  const sub = { id: "sub", data: { type: "folder", parent: "folder" } };
  const deep = { id: "deep", data: { type: "file", parent: "sub" } };
  const oldTrashed = { id: "old", data: { type: "file", parent: "folder", driveTrash: 100 } };
  const plan = planRecursiveTrash([folder, sub, deep, child, oldTrashed, file], [folder, child]);
  assert.deepEqual(plan.items.map((i) => i.id).sort(), ["child", "deep", "folder", "sub"]);
  assert.equal(plan.folderCount, 1);
  assert.equal(plan.descendantCount, 2); // sub + deep (child was explicitly selected)
});

test("planRecursiveRestore restores descendants trashed together and leaves earlier trashed items", () => {
  const root = { id: "root", data: { type: "folder", driveTrash: 200 } };
  const sub = { id: "sub", data: { type: "folder", parent: "root", driveTrash: 200 } };
  const together = { id: "together", data: { type: "file", parent: "sub", driveTrash: 200 } };
  const earlier = { id: "earlier", data: { type: "file", parent: "root", driveTrash: 100 } };
  const restored = planRecursiveRestore([root, sub, together, earlier], [root]).map((i) => i.id).sort();
  assert.deepEqual(restored, ["root", "sub", "together"]);
});

test("confirmRecursiveTrash formats folder descendant count and respects cancel", async () => {
  const trashed: string[] = [];
  const ok = await confirmRecursiveTrash(
    ["folder", "sub", "doc"],
    1,
    2,
    (id) => ({ name: id === "folder" ? "Work" : id, references: id === "doc" ? [{ app: "docs", id: "1", name: "Notes" }] : [] }),
    async (msg) => {
      assert.equal(msg, "Move “Work” and 2 items inside to Trash?\n\nUsed in:\n• Notes (doc)");
      return false;
    },
    async (items) => { trashed.push(...items); },
  );
  assert.equal(ok, false);
  assert.deepEqual(trashed, []);
});
