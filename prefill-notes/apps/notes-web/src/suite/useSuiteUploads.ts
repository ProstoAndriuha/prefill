import { useRef, useState, type RefObject } from "react";
import { local } from "./local";
import { prefix, upload, type Item, type Data } from "./storage";
import { validateWorkspaceFile } from "./import-formats";
import type { DocTemplate, SheetTemplate } from "./templates";

type Options = {
  userId: string;
  app: "drive" | "docs" | "sheets";
  folder: string;
  current: Item | undefined;
  itemsRef: RefObject<Item[]>;
  create: (type: Data["type"], file?: File, template?: DocTemplate | SheetTemplate) => Promise<unknown>;
  save: (item: Item) => Promise<Item>;
  replace: (item: Item) => void;
  attach: (id: string) => void;
  usage: () => Promise<void>;
  say: (text: string) => void;
  fail: (text: string) => void;
  message: (error: unknown) => string;
};

const isAbortError = (e: unknown) =>
  (typeof DOMException !== "undefined" && e instanceof DOMException && e.name === "AbortError") ||
  (e instanceof Error && e.name === "AbortError");
type QueuedUpload = { file: File; targetParent: string; pathSegments?: string[] };
type UploadProgressState = { name: string; pct: number | null; done: number; total: number; cancelling?: boolean };

export function useSuiteUploads({ userId, app, folder, current, itemsRef, create, save, replace, attach, usage, say, fail, message }: Options) {
  const [uploads, setUploads] = useState<string[]>([]);
  const [transferring, busy] = useState(false);
  const [, setUploadPct] = useState<number | null>(null);
  const [uploadState, setUploadState] = useState<UploadProgressState | null>(null);
  const uploadQueueRef = useRef<QueuedUpload[]>([]);
  const uploadRunningRef = useRef(false);
  const uploadCancelAllRef = useRef(false);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const report = (text: string, fraction?: number) => {
    say(text);
    setUploadPct(fraction ?? null);
  };
  async function checkUploads() {
    setUploads((await local.keys(prefix(userId))).map(String));
  }
  function cancelActiveUpload() {
    uploadCancelAllRef.current = true;
    uploadQueueRef.current = [];
    uploadAbortRef.current?.abort();
    setUploadState((prev) => (prev ? { ...prev, cancelling: true } : null));
  }
  async function ensureFolderPath(segments: string[], rootParent: string, folderCache: Map<string, string>): Promise<string> {
    let parentId = rootParent;
    for (const rawName of segments) {
      const name = rawName.trim();
      if (!name) continue;
      const cacheKey = `${parentId}\0${name}`;
      const cached = folderCache.get(cacheKey);
      if (cached) {
        parentId = cached;
        continue;
      }
      const existing = itemsRef.current.find(
        (i) => i.data.type === "folder" && !i.data.driveTrash && (i.data.parent ?? "") === parentId && i.data.name === name,
      );
      if (existing) {
        folderCache.set(cacheKey, existing.id);
        parentId = existing.id;
        continue;
      }
      const created = await save({
        id: crypto.randomUUID(),
        source: "drive",
        version: 0,
        data: { type: "folder", name, created: Date.now(), parent: parentId },
      });
      itemsRef.current = [created, ...itemsRef.current.filter((x) => x.id !== created.id)];
      folderCache.set(cacheKey, created.id);
      parentId = created.id;
    }
    return parentId;
  }
  async function receive(files: File[], entries?: { file: File; pathSegments: string[] }[]) {
    const incoming: QueuedUpload[] = entries
      ? entries.map(({ file, pathSegments }) => ({ file, targetParent: folder, pathSegments }))
      : files.map((file) => {
          const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
          const parts = rel ? rel.split("/").filter(Boolean) : [];
          return { file, targetParent: folder, pathSegments: parts.length > 1 ? parts.slice(0, -1) : undefined };
        });
    if (!incoming.length) return;
    if (!current && app !== "drive") {
      const failures: string[] = [];
      let lastCreated: Item | null = null;
      for (const { file: f } of incoming) {
        try {
          validateWorkspaceFile(f, app);
          if (incoming.length === 1) {
            await create(app, f);
            say("");
            return;
          }
          const name = f.name.replace(/\.[^.]+$/, "") || (app === "docs" ? "Untitled document" : "Untitled spreadsheet");
          const data: Data = { type: app, name, created: Date.now(), parent: folder };
          if (app === "docs") {
            if (/\.(md|markdown)$/i.test(f.name)) data.body = await f.text();
            else {
              const mod = await import("./document-import");
              if (typeof mod.importDocumentWithMeta === "function") {
                const imported = await mod.importDocumentWithMeta(f);
                data.document = imported.doc;
                if (imported.pageSetup !== undefined) (data as Data & { pageSetup?: unknown }).pageSetup = imported.pageSetup;
              } else {
                data.document = await mod.importDocument(f);
              }
            }
          } else {
            const wb = await import("./workbook");
            data.ironcalc = await wb.importWorkbook(f);
          }
          lastCreated = await save({ id: crypto.randomUUID(), source: "drive", version: 0, data });
        } catch (e) {
          failures.push(`${f.name}: ${message(e)}`);
        }
      }
      if (failures.length) fail(`Some files could not be imported: ${failures.join(" · ")}`);
      else if (lastCreated) say(`Imported ${incoming.length} files`);
      return;
    }
    uploadQueueRef.current.push(...incoming);
    setUploadState((prev) =>
      prev
        ? { ...prev, total: prev.total + incoming.length }
        : { name: incoming[0].file.name, pct: 0, done: 0, total: incoming.length },
    );
    if (uploadRunningRef.current) return;
    uploadRunningRef.current = true;
    uploadCancelAllRef.current = false;
    busy(true);
    const folderCache = new Map<string, string>();
    const failures: string[] = [];
    let completed = 0;
    let cancelled = false;
    try {
      while (uploadQueueRef.current.length > 0 && !uploadCancelAllRef.current) {
        const next = uploadQueueRef.current.shift()!;
        const f = next.file;
        const controller = new AbortController();
        uploadAbortRef.current = controller;
        setUploadState((prev) => ({
          name: f.name,
          pct: 0,
          done: completed,
          total: prev ? prev.total : completed + uploadQueueRef.current.length + 1,
        }));
        say("Reading " + f.name);
        try {
          const targetParent = next.pathSegments?.length
            ? await ensureFolderPath(next.pathSegments, next.targetParent, folderCache)
            : next.targetParent;
          const item = await upload(
            f,
            targetParent,
            userId,
            (text, fraction) => {
              say(text);
              setUploadPct(fraction ?? null);
              setUploadState((prev) => (prev ? { ...prev, name: f.name, pct: fraction ?? null } : null));
            },
            controller.signal,
          );
          replace(item);
          itemsRef.current = [item, ...itemsRef.current.filter((x) => x.id !== item.id)];
          if (current) attach(item.id);
          completed++;
          setUploadState((prev) => (prev ? { ...prev, done: completed } : null));
        } catch (e) {
          if (isAbortError(e) || uploadCancelAllRef.current) {
            cancelled = true;
            break;
          }
          failures.push(`${f.name}: ${message(e)}`);
          completed++;
          setUploadState((prev) => (prev ? { ...prev, done: completed } : null));
        }
      }
      await usage().catch(() => {});
      if (cancelled) say("Upload cancelled");
      else if (failures.length) {
        fail(`${failures.length} upload${failures.length === 1 ? "" : "s"} failed: ${failures.join(" · ")}`);
        say("");
      } else {
        say(completed === 1 ? "Uploaded 1 file" : `Uploaded ${completed} files`);
      }
    } finally {
      uploadAbortRef.current = null;
      uploadRunningRef.current = false;
      uploadCancelAllRef.current = false;
      busy(false);
      setUploadPct(null);
      setUploadState(null);
      await checkUploads();
    }
  }
  return { uploads, transferring, busy, uploadState, setUploadPct, report, checkUploads, cancelActiveUpload, receive };
}
