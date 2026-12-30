import { vault } from "./crypto/client";
import { spaNavigate } from "../../../../prefill-web/src/spa";

/** Go to Journal (or another prefill app) in this tab without asking for the password again. */
export async function handOffTo(target: "journal" | "notes" | "drive" | "docs" | "sheets" | "books", href = "/" + target + "/") {
  if (spaNavigate(href, target)) return;
  const key = await vault.handOver().catch(() => null);
  window.name = key ? `prefill-handoff:${target}:${key}` : "";
  location.assign(href);
}
