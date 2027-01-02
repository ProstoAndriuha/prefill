import { useCallback, useEffect, useRef, useState } from "react";
import { codeApi, type PortalInfo } from "./api";
import { PORTAL_RETRY_MS, visiblePortals } from "./portalDiscovery";

export type PortalScript = { name: string; manager: string };
const EMPTY_PORTALS: PortalInfo[] = [];
const EMPTY_SCRIPTS: PortalScript[] = [];
export function usePortalDiscovery(threadId: string, enabled: boolean) {
  const [portals, setPortals] = useState<PortalInfo[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [scripts, setScripts] = useState<PortalScript[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const busy = useRef(false);
  const scriptsFetched = useRef(0);
  const refresh = useCallback(async (forceScripts = false) => {
    if (!enabled || busy.current) return;
    const id = ++generation.current;
    busy.current = true; setLoading(true);
    try {
      const includeScripts = forceScripts || Date.now() - scriptsFetched.current > 60000;
      const res = await codeApi.getPortals(threadId, includeScripts);
      if (id !== generation.current) return;
      setLoadedFor(threadId); setPortals(visiblePortals(res.portals)); setError(null);
      if (includeScripts) { setScripts(res.scripts ?? []); scriptsFetched.current = Date.now(); }
    } catch (e) {
      if (id !== generation.current) return;
      setPortals([]); setError(e instanceof Error ? e.message : "Failed to discover ports");
    } finally {
      if (id === generation.current) { busy.current = false; setLoading(false); }
    }
  }, [threadId, enabled]);
  useEffect(() => {
    ++generation.current; busy.current = false; scriptsFetched.current = 0;
    setLoadedFor(null); setPortals([]); setScripts([]); setError(null); setLoading(false);
    if (!enabled) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), PORTAL_RETRY_MS);
    return () => { window.clearInterval(timer); ++generation.current; busy.current = false; };
  }, [enabled, refresh]);
  const current = enabled && loadedFor === threadId;
  return { portals: current ? portals : EMPTY_PORTALS, scripts: current ? scripts : EMPTY_SCRIPTS, loading, error, refresh };
}
