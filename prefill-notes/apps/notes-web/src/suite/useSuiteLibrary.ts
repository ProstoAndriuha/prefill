import { bookKey } from "./books/model";
import { useEffect, useMemo } from "react";

import { scanDuplicateFiles, startDuplicateScan } from "./duplicates";
import { bytes, isFile, type Item } from "./storage";

import { itemBytes, kindOf } from "./bits";

import type { useSuiteState } from "./useSuiteState";
import type { useSuiteFileActions } from "./useSuiteFileActions";
type Options = Pick<ReturnType<typeof useSuiteState>, "app" | "items" | "view" | "folder" | "search" | "sort" | "sortDir" | "largeEnough" | "typeFilter" | "readings" | "source" | "dupGroups" | "setDupGroups" | "setDupBusy" | "setDupFailed" | "dupRetry" | "setExpandedFolders"> & Pick<ReturnType<typeof useSuiteFileActions>, "usedIn">;

export function useSuiteLibrary({ app, items, view, folder, search, sort, sortDir, largeEnough, typeFilter, readings, source, dupGroups, setDupGroups, setDupBusy, setDupFailed, dupRetry, setExpandedFolders, usedIn }: Options) {
  function parents(id: string) {
    const chain: Item[] = [];
    while (id && !chain.some((i) => i.id === id)) {
      const i = items.find((v) => v.id === id);
      if (!i) break;
      chain.unshift(i);
      id = i.data.parent ?? "";
    }
    return chain;
  }
  const folders = items.filter((i) => i.data.type === "folder" && !i.data.driveTrash);
  const allTrashed = items.filter((i) => !!i.data.driveTrash);
  const allDocs = items.filter((i) => i.data.type === "docs" && !i.data.driveTrash);
  const allSheets = items.filter((i) => i.data.type === "sheets" && !i.data.driveTrash);
  const foldersByParent = useMemo(() => {
    const map = new Map<string, Item[]>();
    const liveIds = new Set(folders.map((f) => f.id));
    for (const f of folders) {
      const pid = f.data.parent && liveIds.has(f.data.parent) ? f.data.parent : "";
      const bucket = map.get(pid);
      if (bucket) bucket.push(f);
      else map.set(pid, [f]);
    }
    for (const bucket of map.values()) bucket.sort((a, b) => a.data.name.localeCompare(b.data.name));
    return map;
  }, [folders]);
  const toggleFolderExpand = (id: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Duplicates are checked locally by size then by an exact SHA-256 of the decrypted bytes.
  useEffect(() => {
    if (view !== "Duplicates") {
      setDupGroups(null);
      setDupFailed(0);
      setDupBusy(false);
      return;
    }
    setDupBusy(true);
    const files = items.filter((i) => isFile(i) && !i.data.driveTrash);
    return startDuplicateScan(
      () => scanDuplicateFiles(files, itemBytes, bytes),
      ({ groups, failed }) => {
        setDupGroups(groups);
        setDupFailed(failed);
        setDupBusy(false);
      },
    );
  }, [view, items, dupRetry]);
  const extraCopies = dupGroups?.reduce((total, group) => total + group.length - 1, 0) ?? 0;
  const dupIds = useMemo(() => new Set((dupGroups ?? []).flat().map((i) => i.id)), [dupGroups]);

  const matchesType = (i: Item) => {
    const kind = kindOf(i);
    switch (typeFilter) {
      case "images": return kind === "image";
      case "documents": return ["docs", "markdown"].includes(kind);
      case "spreadsheets": return ["sheets", "csv"].includes(kind);
      case "epub": case "pdf": case "audio": case "video": return kind === typeFilter;
      case "other": return !["image", "docs", "markdown", "sheets", "csv", "pdf", "epub", "audio", "video"].includes(kind);
      default: return true;
    }
  };
  const visible = items
    .filter((i) => {
      const d = i.data;
      if (app !== "drive" && d.type !== app) return false;
      if (!!d.driveTrash !== (view === "Trash")) return false;
      if (view === "Home") return false;
      const needle = search.trim().toLowerCase();
      if (!d.name.toLowerCase().includes(needle)) return false;
      if (view === "Large files" && !largeEnough?.(itemBytes(i))) return false;
      if (needle) return app !== "drive" || view === "Trash" || matchesType(i);
      if (view === "Attachments")
        return isFile(i) && (i.source !== "drive" || usedIn(i).length > 0) && (!source || i.source === source || usedIn(i).some((v) => v.app === source));
      if (view === "Starred") return d.star;
      if (view === "Images") return kindOf(i) === "image";
      if (view === "Books") return readings.some((r) => !r.data.hidden && r.data.file === bookKey(i));
      if (view === "PDFs") return kindOf(i) === "pdf";
      if (view === "Recently modified") return Date.now() - (d.updated ?? d.created) <= 7 * 86400000 && isFile(i);
      if (view === "Duplicates") return dupIds.has(i.id);
      if (view === "Recent") return d.type !== "folder";
      if (app === "drive" && !matchesType(i)) return false;
      return app !== "drive" || search || view !== "My files" || (folders.some((f) => f.id === d.parent) ? d.parent : "") === folder;
    })
    .sort((a, b) => {
      if (view === "Duplicates") {
        return (dupGroups?.findIndex((g) => g.some((x) => x.id === a.id)) ?? 0) - (dupGroups?.findIndex((g) => g.some((x) => x.id === b.id)) ?? 0) || a.data.name.localeCompare(b.data.name);
      }
      const dir = sortDir === "asc" ? 1 : -1;
      if (sort === "Name") return dir * a.data.name.localeCompare(b.data.name);
      if (sort === "Size") return dir * (itemBytes(a) - itemBytes(b));
      const timeA = view === "Trash" ? (a.data.driveTrash ?? a.data.updated ?? a.data.created) : (a.data.updated ?? a.data.created);
      const timeB = view === "Trash" ? (b.data.driveTrash ?? b.data.updated ?? b.data.created) : (b.data.updated ?? b.data.created);
      return dir * (timeA - timeB);
    });
  return { parents, folders, allTrashed, allDocs, allSheets, foldersByParent, toggleFolderExpand, extraCopies, dupIds, visible };
}
