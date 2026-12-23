import { vault } from "./crypto/client";

/** Go to another prefill app in this tab without asking for the password again. */
export async function handOffTo(target: "notes" | "tasks" | "drive" | "docs" | "sheets" | "books", href = "/" + target + "/") {
  const key = await vault.handOver().catch(() => null);
  window.name = key ? `prefill-handoff:${target}:${key}` : "";
  location.assign(href);
}
