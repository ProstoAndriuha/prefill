import type { Item } from "./storage";
import { message } from "./useSuitePersistence";

import { useEffect } from "react";

import { type Link, checkUpdates, sources, catalog, hydrateSourceFromCache } from "./storage";

import type { useSuiteState } from "./useSuiteState";
import type { useSuitePersistence } from "./useSuitePersistence";
import type { useSuiteUploads } from "./useSuiteUploads";
type Options = Pick<ReturnType<typeof useSuiteState>, "app" | "generation" | "refresh" | "reload" | "cursors" | "names" | "initialWarm" | "list" | "links" | "say" | "fail" | "setReadings" | "selected" | "pick" | "active" | "setPalette">
  & Pick<ReturnType<typeof useSuitePersistence>, "pending" | "timer" | "act" | "usage" | "edit" | "flush">
  & Pick<ReturnType<typeof useSuiteUploads>, "transferring" | "checkUploads">;

export function useSuiteSync({ app, generation, refresh, reload, cursors, names, initialWarm, list, links, say, fail, setReadings, selected, pick, active, setPalette, pending, timer, act, usage, edit, flush, transferring, checkUploads }: Options) {
  useEffect(() => {
    let alive = true;
    async function load() {
      const initial = generation.current;
      // On cold start, hydrate from the encrypted IndexedDB cache first for instant paint.
      if (!refresh && !initialWarm) {
        const cached = await Promise.all(sources.map((s) => hydrateSourceFromCache(s).catch(() => null)));
        if (alive && initial === generation.current && !pending.current && cached.some(Boolean)) {
          const all: Item[] = [];
          const map = new Map<string, Link[]>();
          cached.forEach((val, i) => {
            if (!val) return;
            cursors.current.set(sources[i], val.since);
            if (sources[i] === "drive") setReadings(val.readings);
            all.push(...val.items);
            for (const [k, value] of val.names) names.current.set(k, value);
            for (const [id, ns] of val.refs) map.set(id, [...(map.get(id) ?? []), ...ns]);
          });
          list(all);
          links(map);
          say("");
          const target = all.find((i) => i.id === location.hash.slice(1));
          if (target && !target.data.driveTrash) {
            if (target.data.type === app) act(() => edit(target));
            else pick(target.id);
          }
        }
      }
      const results = await Promise.allSettled(sources.map(catalog));
      if (!alive || initial !== generation.current || pending.current) return;
      const all: Item[] = [];
      const map = new Map<string, Link[]>();
      results.forEach((r, i) => {
        if (r.status === "rejected") {
          fail("Could not load " + sources[i] + ". " + message(r.reason));
          return;
        }
        cursors.current.set(sources[i], r.value.since);
        if (sources[i] === "drive") setReadings(r.value.readings);
        all.push(...r.value.items);
        for (const [k, value] of r.value.names) names.current.set(k, value);
        for (const [id, ns] of r.value.refs) map.set(id, [...(map.get(id) ?? []), ...ns]);
      });
      list(all);
      links(map);
      say("");
      const target = all.find((i) => i.id === location.hash.slice(1));
      if (!refresh && target && !target.data.driveTrash) {
        if (target.data.type === app) act(() => edit(target));
        else pick(target.id);
      }
    }
    act(load);
    void checkUploads().catch(() => {});
    function keys(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!document.querySelector("dialog[open]")) setPalette((v) => !v);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        act(flush);
      }
    }
    function warn(e: BeforeUnloadEvent) {
      if (pending.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    const retry = () => act(flush);
    addEventListener("keydown", keys);
    addEventListener("beforeunload", warn);
    addEventListener("online", retry);
    return () => {
      alive = false;
      removeEventListener("keydown", keys);
      removeEventListener("beforeunload", warn);
      removeEventListener("online", retry);
      clearTimeout(timer.current);
    };
  }, [refresh]);
  useEffect(() => {
    if (active || selected || transferring) return;
    let alive = true;
    const check = async () => {
      if (document.hidden || pending.current) return;
      const changes = await Promise.all([...cursors.current].map(([source, since]) => checkUpdates(source, since).catch(() => false)));
      if (alive && changes.some(Boolean)) {
        reload((n) => n + 1);
        void usage().catch(() => {});
      }
    };
    const interval = setInterval(check, 20000);
    addEventListener("focus", check);
    return () => {
      alive = false;
      clearInterval(interval);
      removeEventListener("focus", check);
    };
  }, [active, selected, transferring]);
}
