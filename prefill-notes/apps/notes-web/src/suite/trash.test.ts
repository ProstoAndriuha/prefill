import assert from "node:assert/strict";
import { test } from "node:test";
import { planBulkTrash } from "./trash.ts";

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
