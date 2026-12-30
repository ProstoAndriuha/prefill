import { vault } from "./crypto/client";
import { isSpaEnabled, spaNavigate } from "../../../../prefill-web/src/spa";

/** Another prefill app that made this one: names for the hand-off key and links. */
export type OtherApp = "notes" | "journal" | "tasks" | "drive" | "docs" | "sheets" | "books";
const PREFIX = "prefill-handoff:";

/**
 * Go to another prefill app in this tab without asking for the password again.
 * Uses SPA navigation when running in the unified shell, otherwise `window.name` + `location.assign`.
 */
export async function handOffTo(target: OtherApp, href = "/" + target + "/") {
  const needsCrossWorkerKey = target === "tasks" || target === "journal" || !isSpaEnabled();
  const key = needsCrossWorkerKey ? await vault.handOver().catch(() => null) : null;
  if (spaNavigate(href, target, key)) return;
  window.name = key ? `${PREFIX}${target}:${key}` : "";
  location.assign(href);
}

async function putRecord(source: "notes" | "tasks" | "journal", id: string, data: unknown) {
  const ciphertext = await vault.sealRecord(id, data);
  const res = await fetch(`/${source}/api/records/${id}`, {
    method: "PUT",
    headers: { "x-prefill-app": source, "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ ciphertext, base_version: 0, category: "record" }),
  });
  if (!res.ok) throw new Error(`Could not save to ${source}.`);
}

/** Create a task in Tasks, with a link back to where it came from. Returns the new task's id. */
export async function createTask(input: { title: string; notes?: string; due?: string | null }): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  await putRecord("tasks", id, {
    type: "task",
    title: input.title.slice(0, 300),
    notes: input.notes ?? "",
    list: "",
    due: input.due ?? null,
    time: null,
    priority: 0,
    repeat: null,
    remind: null,
    tags: [],
    subtasks: [],
    estimate: null,
    section: null,
    files: [],
    place: null,
    done: null,
    order: now,
    created: now,
    updated: now,
  });
  return id;
}

/** Save a new page straight into Notes (used by quick capture and the suite home). */
export async function createNoteRecord(input: { title?: string; body: string }, notebook = ""): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  const firstLine = input.body.trim().split("\n")[0]?.replace(/^#+\s*/, "").trim() ?? "";
  await putRecord("notes", id, {
    type: "page",
    notebook,
    title: (input.title ?? firstLine).slice(0, 120) || "Untitled",
    body: input.body,
    created: now,
    updated: now,
  });
  return id;
}
