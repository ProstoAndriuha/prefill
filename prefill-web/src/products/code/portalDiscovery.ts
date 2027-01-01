import type { PortalInfo } from "./api";

export const PORTAL_RETRY_MS = 5000;
const INFRASTRUCTURE_PORTS = new Set([5432, 6379, 7681, 22022]);

export function visiblePortals(portals: PortalInfo[]): PortalInfo[] {
  return portals.filter(({ port }) => Number.isInteger(port) && port >= 1024 && port <= 65535 && !INFRASTRUCTURE_PORTS.has(port));
}

export function isRunningPortal(portal: PortalInfo): boolean {
  return portal.health === undefined || portal.health === "unknown" || portal.health === "healthy" || portal.health === "unhealthy";
}

export function safePortalPath(value: string): string | null {
  const path = value.trim();
  if (!path.startsWith("/") || path.startsWith("//") || /[\\\x00-\x1f]/.test(path)) return null;
  try {
    const parsed = new URL(path, "https://preview.invalid");
    if (parsed.origin !== "https://preview.invalid" || decodeURIComponent(parsed.pathname).split("/").includes("..")) return null;
    return parsed.pathname + parsed.search + parsed.hash;
  } catch { return null; }
}

export function contextText(value: unknown, limit = 160): string {
  return typeof value === "string" ? value.replace(/[\x00-\x1f\x7f\x60]/g, " ").trim().slice(0, limit) : "";
}

export function safeSourcePath(value: unknown): string | null {
  const path = contextText(value, 300);
  if (!path || path.startsWith("/") || path.includes("\\") || path.split("/").some(p => !p || p === "." || p === "..") || !/^[\w./@ -]+\.[a-z\d]+$/i.test(path)) return null;
  return path;
}

export function sanitizePreviewText(value: unknown, limit = 500): string {
  return contextText(value, limit)
    .replace(/\b(Bearer|Basic)\s+[^\s,;]+/gi, "$1 [redacted]")
    .replace(/\b(password|passwd|token|secret|api[_-]?key|authorization|cookie|session)\s*[:=]\s*["']?[^\s,"';]+/gi, "$1=[redacted]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{15,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, "[redacted]")
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, "$1");
}
