import type { PortalInfo } from "./api";

export const PORTAL_RETRY_MS = 5000;
const INFRASTRUCTURE_PORTS = new Set([7681, 22022]);

export function visiblePortals(portals: PortalInfo[]): PortalInfo[] {
  return portals.filter(({ port }) => !INFRASTRUCTURE_PORTS.has(port));
}
