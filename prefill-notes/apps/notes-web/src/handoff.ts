import type { MouseEvent } from "react";
import { getAppId } from "./base";
import { vault } from "./crypto/client";
import { consumeInMemoryHandoff, isSpaEnabled, spaNavigate } from "../../../../prefill-web/src/spa";
const PREFIX = "prefill-handoff:";

/** Another app in this tab may have left the unlocked account key in window.name. Read it once and clear it. */
const incoming = (() => {
  if (typeof window === "undefined" || !window.name.startsWith(PREFIX)) return null;
  const raw = window.name;
  window.name = "";
  const cut = raw.indexOf(":", PREFIX.length);
  if (cut < 0) return null;
  return raw.slice(PREFIX.length, cut) === getAppId() ? raw.slice(cut + 1) : null;
})();

/** The account key handed over by the app we just came from, if any. */
export const handedKey = () => consumeInMemoryHandoff(getAppId()) ?? incoming;

/**
 * Follow an in-app link to another prefill app without making the person type their password again.
 * In the unified SPA shell, switches in-place with zero page reload; otherwise falls back to
 * `window.name` handoff + `location.assign`.
 */
export async function switchApp(e: MouseEvent<HTMLAnchorElement>, target: "drive" | "docs" | "sheets" | "books" | "notes" | "journal" | "tasks" | "code",beforeSwitch?:()=>Promise<void>) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const href = e.currentTarget.getAttribute("href") || `/${target}/`;
  const dest = new URL(href,location.href);
  if(dest.origin!==location.origin || !dest.pathname.startsWith("/"+target+"/")) return;
  try{await beforeSwitch?.()}catch{alert("Save or export your changes before switching apps.");return}
  const needsCrossWorkerKey = target === "tasks" || target === "journal" || !isSpaEnabled();
  const key = needsCrossWorkerKey ? await vault.handOver().catch(() => null) : null;
  if (spaNavigate(href, target, key)) return;
  window.name = key ? `${PREFIX}${target}:${key}` : "";
  location.assign(href);
}
