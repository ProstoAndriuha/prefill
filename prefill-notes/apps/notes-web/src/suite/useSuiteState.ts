import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getAppId } from "../base";
import { usePhone } from "../device";
import { usePrivateMode } from "./privacy";
import { largeFileFilter } from "./large-files";
import { sources, peekCatalog, type Item, type Link } from "./storage";
import type { RecordRow } from "./books/model";
import type { SheetsApi } from "./Sheets";
import { burstOn } from "../celebrate";
import { motionElement } from "./product-motion";

export function useSuiteState() {
  const currentAppId = getAppId();
  const app = currentAppId === "notes" || currentAppId === "books" || currentAppId === "code" ? "drive" : currentAppId;
  const labelFor = (v: string) => (v === "My files" ? (app === "docs" ? "Documents" : app === "sheets" ? "Spreadsheets" : "My files") : v);
  const phone = usePhone();
  const privateMode = usePrivateMode();
  const generation = useRef(0);
  const [refresh, reload] = useState(0);
  const cursors = useRef(new Map<(typeof sources)[number], number>());
  const [review, reviewing] = useState(false);
  const names = useRef(new Map<string, string>());
  const initialWarm = useMemo(() => {
    const warm = sources.map(peekCatalog);
    if (!warm.some(Boolean)) return null;
    const all: Item[] = [];
    const map = new Map<string, Link[]>();
    let warmReadings: RecordRow[] = [];
    warm.forEach((val, i) => {
      if (!val) return;
      cursors.current.set(sources[i], val.since);
      if (sources[i] === "drive") warmReadings = val.readings;
      all.push(...val.items);
      for (const [k, value] of val.names) names.current.set(k, value);
      for (const [id, ns] of val.refs) map.set(id, [...(map.get(id) ?? []), ...ns]);
    });
    return { all, map, warmReadings };
  }, []);
  const [items, list] = useState<Item[]>(() => initialWarm?.all ?? []);
  const [refs, links] = useState(() => initialWarm?.map ?? new Map<string, Link[]>());
  const [view, show] = useState(() => (new URLSearchParams(location.search).get("home") ? "Home" : "My files"));
  const [folder, enter] = useState("");
  const [search, find] = useState("");
  const [sort, order] = useState("Updated");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const pickSort = (col: string) => {
    if (sort === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      order(col);
      setSortDir(col === "Name" ? "asc" : "desc");
    }
  };
  const [sizeMB, setSizeMB] = useState("1");
  const largeEnough = largeFileFilter(sizeMB);
  const [typeFilter, setTypeFilter] = useState("all");
  const [layout, setLayoutState] = useState<"list" | "grid">(() => {
    try {
      return localStorage.getItem("prefill-layout-" + app) === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  const setLayout = (l: "list" | "grid") => {
    setLayoutState(l);
    try {
      localStorage.setItem("prefill-layout-" + app, l);
    } catch {
      /* private mode */
    }
  };
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkMove, setBulkMove] = useState(false);
  const [status, say] = useState(() => (initialWarm ? "" : "Opening…"));
  const [error, fail] = useState("");
  const [readings, setReadings] = useState<RecordRow[]>(() => initialWarm?.warmReadings ?? []);
  const [selected, pick] = useState("");
  const [moreMenu, setMoreMenu] = useState(false);
  const [move, moving] = useState(false);
  const [active, open] = useState("");
  const [picker, choose] = useState(false);
  const [source, filter] = useState("");
  const [menu, toggle] = useState(false);
  const [newMenu, setNewMenu] = useState(false);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const [fileMenu, setFileMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!fileMenu || !fileMenuRef.current) return;
    const rect = fileMenuRef.current.getBoundingClientRect();
    const clampedX = Math.max(8, Math.min(fileMenu.x, window.innerWidth - rect.width - 8));
    const clampedY = Math.max(8, Math.min(fileMenu.y, window.innerHeight - rect.height - 8));
    if (clampedX !== fileMenu.x || clampedY !== fileMenu.y) {
      setFileMenu((prev) => (prev ? { ...prev, x: clampedX, y: clampedY } : null));
    }
  }, [fileMenu]);
  useEffect(() => {
    if (!fileMenu) return;
    fileMenuRef.current?.querySelector("button")?.focus();
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !fileMenuRef.current?.contains(e.target)) setFileMenu(null);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setFileMenu(null); };
    const close = () => setFileMenu(null);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
    };
  }, [fileMenu]);
  useEffect(() => {
    if (!newMenu) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Element && !e.target.closest("[data-new-menu]")) setNewMenu(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNewMenu(false);
        Array.from(document.querySelectorAll<HTMLButtonElement>("[data-new-menu] button[aria-expanded=true]")).find((b) => b.offsetWidth > 0)?.focus();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [newMenu]);
  const [settings, setSettings] = useState(false);
  const [sharing, setSharing] = useState("");
  const [storageOpen, setStorageOpen] = useState(false);
  const [titleOpen, setTitleOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [dupGroups, setDupGroups] = useState<Item[][] | null>(null);
  const [dupBusy, setDupBusy] = useState(false);
  const [dupFailed, setDupFailed] = useState(0);
  const [dupRetry, setDupRetry] = useState(0);
  const itemsRef = useRef<Item[]>([]);
  const [dragOverlay, setDragOverlay] = useState(false);
  const dragDepthRef = useRef(0);
  const draggingIdsRef = useRef<string[]>([]);
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const folderInput = useRef<HTMLInputElement>(null);
  const sheetsApi = useRef<SheetsApi | null>(null);
  const registerSheets = useCallback((api: SheetsApi | null) => {
    sheetsApi.current = api;
  }, []);
  type DialogRequest =
    | { kind: "prompt"; title: string; initial: string; confirmLabel: string; resolve: (value: string | null) => void }
    | { kind: "confirm"; message: string; confirmLabel: string; resolve: (ok: boolean) => void };
  const [dialog, setDialog] = useState<DialogRequest | null>(null);
  const ask = (title: string, initial = "", confirmLabel = "Save") => new Promise<string | null>((resolve) => setDialog({ kind: "prompt", title, initial, confirmLabel, resolve }));
  const askConfirm = (message: string, confirmLabel = "Confirm") => new Promise<boolean>((resolve) => setDialog({ kind: "confirm", message, confirmLabel, resolve }));
  const finishDialog = (value: string | boolean | null) => {
    const current = dialog;
    setDialog(null);
    if (!current) return;
    if (current.kind === "prompt") current.resolve(typeof value === "string" ? value : null);
    else current.resolve(!!value);
  };
  useEffect(() => {
    if (!/^(Uploaded|Restored|Created|Moved|Downloaded)/.test(status)) return;
    const target = document.querySelector(".suite .status");
    motionElement(target, "save");
    if (/^(Uploaded|Restored|Created)/.test(status)) burstOn(target, { count: 14, distance: 36, size: 4 });
  }, [status]);
  useEffect(() => {
    if (status !== "Saved") return;
    const t = setTimeout(() => say(""), 2500);
    return () => clearTimeout(t);
  }, [status]);
  const input = useRef<HTMLInputElement>(null);
  const query = useRef<HTMLInputElement>(null);
  const selectionAnchor = useRef("");
  const docsInsert = useRef<((id: string) => void) | null>(null);
  const current = items.find((i) => i.id === active);
  const file = items.find((i) => i.id === selected);
  const latest = useRef(current);
  latest.current = current;
  itemsRef.current = items;
  return {
    currentAppId, app, labelFor, phone, privateMode, generation, refresh, reload,
    cursors, review, reviewing, names, initialWarm, items, list, refs,
    links, view, show, folder, enter, search, find, sort,
    order, sortDir, setSortDir, pickSort, sizeMB, setSizeMB, largeEnough, typeFilter,
    setTypeFilter, layout, setLayout, checked, setChecked, bulkMove, setBulkMove, status,
    say, error, fail, readings, setReadings, selected, pick, moreMenu,
    setMoreMenu, move, moving, active, open, picker, choose, source,
    filter, menu, toggle, newMenu, setNewMenu, newMenuRef, fileMenu, setFileMenu,
    fileMenuRef, settings, setSettings, sharing, setSharing, storageOpen, setStorageOpen, titleOpen,
    setTitleOpen, palette, setPalette, dupGroups, setDupGroups, dupBusy, setDupBusy, dupFailed,
    setDupFailed, dupRetry, setDupRetry, itemsRef, dragOverlay, setDragOverlay, dragDepthRef, draggingIdsRef,
    draggingIds, setDraggingIds, dropTargetId, setDropTargetId, expandedFolders, setExpandedFolders, folderInput, sheetsApi,
    registerSheets, dialog, ask, askConfirm, finishDialog, input, query, selectionAnchor,
    docsInsert, current, file, latest,
  };
}
