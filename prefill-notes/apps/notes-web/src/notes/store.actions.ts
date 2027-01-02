import type { Dispatch, RefObject } from "react";
import type { Status, SaveState } from "./store";
import { reference } from "../DrivePicker";
import { emptyDoc, serialize } from "./draw";
import { isFile, isNotebook, isPage, isPicture, type Content, type Entry, type Notebook, type Page, type Picture } from "./types";
import { fileBytes, maxFileBytes, parsePdf, readFile, serializePdf, storageInfo, uploadFile } from "./files";
import { api, ApiError, errorMessage } from "../api";
import { report } from "../report";
import { freeStoredBlob } from "./store.pending";

type ActionsContext = {
  entries: RefObject<Map<string, Entry>>;
  dirty: RefObject<Map<string, Content>>;
  setState: Dispatch<Partial<{ status: Status; save: SaveState; error: string | null }>>;
  touch: () => void;
  schedule: (id: string) => void;
  flush: (id: string) => Promise<void>;
};

type AttachmentsContext = Omit<ActionsContext, "schedule"> & {
  timers: RefObject<Map<string, ReturnType<typeof setTimeout>>>;
  chains: RefObject<Map<string, Promise<void>>>;
  pixels: RefObject<Map<string, string>>;
  fetching: RefObject<Map<string, Promise<void>>>;
  unfetched: RefObject<Set<string>>;
  usage: RefObject<(bytes: number) => void>;
  pull: (force?: string) => Promise<void>;
  flush: (id: string) => Promise<void>;
};

export function noteEdits({ entries, dirty, setState, touch, schedule, flush }: ActionsContext) {
  // ── actions
  function edit<T extends Content>(id: string, change: (data: T) => T) {
    const entry = entries.current.get(id);
    if (!entry) return;
    const data = change(entry.data as T);
    entry.data = data;
    dirty.current.set(id, data);
    setState({ save: { kind: "saving" } });
    touch();
    schedule(id);
  }

  function create(data: Content, id: string = crypto.randomUUID()): string {
    entries.current.set(id, { id, version: 0, data });
    dirty.current.set(id, data);
    touch();
    void flush(id);
    return id;
  }

  /** A folder, at the top level or inside another folder. */
  const createNotebook = (name: string, parent: string | null = null) =>
    create({ type: "notebook", name, cover: 0, created: Date.now(), parent });
  /** A page in a folder, or at the top level when `notebook` is "". */
  const createPage = (notebook: string, title = "", body = "", kind?: "canvas" | "pdf") =>
    create({ type: "page", notebook, title, body, ...(kind ? { kind } : {}), created: Date.now(), updated: Date.now() });
  /** An empty drawing page. */
  const createCanvas = (notebook: string, title = "") => createPage(notebook, title, serialize(emptyDoc()), "canvas");
  const moveNotebook = (id: string, parent: string | null) => edit<Notebook>(id, (n) => ({ ...n, parent }));
  const duplicatePage = (id: string): string | null => {
    const e = entries.current.get(id);
    return e && e.data.type === "page" ? createPage(e.data.notebook, `${e.data.title || "Untitled"} copy`, e.data.body, e.data.kind) : null;
  };

  const renameNotebook = (id: string, name: string) => edit<Notebook>(id, (n) => ({ ...n, name }));
  const colorNotebook = (id: string, color?: string) => edit<Notebook>(id, (n) => ({ ...n, color }));
  const editPage = (id: string, patch: Partial<Pick<Page, "title" | "body" | "notebook" | "starred" | "icon" | "paper" | "font">>) =>
    edit<Page>(id, (p) => ({ ...p, ...patch, updated: Date.now() }));

  return { edit, create, createNotebook, createPage, createCanvas, moveNotebook, duplicatePage, renameNotebook, colorNotebook, editPage };
}

export function noteAttachments(context: AttachmentsContext, actions: ReturnType<typeof noteEdits>) {
  const { entries, dirty, timers, chains, pixels, fetching, unfetched, usage, setState, touch, pull, flush } = context;
  const { create, createPage } = actions;
  /** Delete records (a page, or a notebook and its pages). Never-saved ones just disappear. */
  async function remove(ids: string[], group?: string) {
    for (const id of ids) {
      clearTimeout(timers.current.get(id));
      await chains.current.get(id); // let an in-flight save land first, so the version is right
      const entry = entries.current.get(id);
      if (!entry) continue;
      if (group && (!(isPage(entry) || isNotebook(entry)) || entry.data.trash?.group !== group)) continue;
      if (group && dirty.current.has(id)) {
        await flush(id);
        if (dirty.current.has(id) || entries.current.get(id) !== entry || !(isPage(entry) || isNotebook(entry)) || entry.data.trash?.group !== group) continue;
      }
      // Keep attachments referenced until the server confirms the page deletion.
      try {
        if (entry.version) usage.current((await api.deleteRecord(id, entry.version)).storage_used_bytes);
        if (entries.current.get(id) !== entry) continue;
        dirty.current.delete(id);
        entries.current.delete(id);
        touch();
        if ((isFile(entry) || isPicture(entry)) && entry.data.ext) void freeStoredBlob(id, usage);
      } catch (e) {
        setState({ save: { kind: "error", message: errorMessage(e) } });
        await pull().catch(() => {});
        return;
      }
    }
  }

  /**
   * Encrypt a file and put it in object storage. False when that was refused or failed, with the
   * reason shown in the status bar.
   */
  async function toBucket(id: string, f: File): Promise<boolean> {
    try {
      await uploadFile(id, f);
    } catch (e) {
      void api.deleteBlob(id).catch(() => {}); // free the reserved room if the upload half-happened
      // A refusal (out of room, too big) is the person's to fix; anything else is ours.
      if (!(e instanceof ApiError && e.status < 500)) void report("upload", e, { size: f.size > 50 << 20 ? ">50MB" : f.size > 10 << 20 ? ">10MB" : "<=10MB" });
      setState({ save: { kind: "error", message: errorMessage(e) } });
      return false;
    }
    usage.current((await api.me().catch(() => null))?.plan.storage_used_bytes ?? 0);
    return true;
  }

  /** Whether files go to object storage. Null, with the reason shown, when the server can't be asked. */
  async function usesBucket(): Promise<boolean | null> {
    try {
      return (await storageInfo()).enabled;
    } catch (e) {
      setState({ save: { kind: "error", message: errorMessage(e) } });
      return null;
    }
  }

  /** Store an image's pixels as their own record; the drawing refers to it by id. */
  async function createImage(dataUrl: string): Promise<string | null> {
    const external = await usesBucket();
    if (external === null) return null;
    if (!external) return create({ type: "image", data: dataUrl, created: Date.now() });
    const mime = dataUrl.slice("data:".length, dataUrl.indexOf(";"));
    const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
    const id = crypto.randomUUID();
    if (!(await toBucket(id, new File([bytes], "picture", { type: mime })))) return null;
    pixels.current.set(id, dataUrl);
    return create({ type: "image", data: "", ext: true, mime, created: Date.now() }, id);
  }

  /** Join any background read. An explicit export can retry a previous failure. */
  async function readPicture(id: string) {
    const entry = entries.current.get(id);
    if (!entry || !isPicture(entry)) return;
    if (!entry.data.ext) return entry.data.data;
    if (!pixels.current.has(id)) {
      if (!fetching.current.has(id)) fetching.current.set(id, loadPicture(id, entry.data));
      await fetching.current.get(id);
    }
    return pixels.current.get(id);
  }

  /** Download a stored picture and keep it as a data URL, which drawings and their exports embed. */
  async function loadPicture(id: string, picture: Picture) {
    try {
      const bytes = await fileBytes(id, { type: "file", name: "picture", mime: picture.mime ?? "image/webp", size: 0, data: "", ext: true, created: picture.created });
      const url = await new Promise<string>((ok, bad) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result));
        r.onerror = () => bad(r.error);
        r.readAsDataURL(new Blob([bytes as BlobPart], { type: picture.mime ?? "image/webp" }));
      });
      unfetched.current.delete(id);
      pixels.current.set(id, url);
      touch();
    } catch {
      unfetched.current.add(id);
    } finally {
      fetching.current.delete(id);
    }
  }

  /** A file's bytes as a record of their own. Null when it is empty or over the size ceiling. */
  async function createFile(f: File): Promise<string | null> {
    const link=reference(f)
    if(link) {
      if(!entries.current.has(link.id))create(link.meta,link.id)
      return link.id
    }
    const external = await usesBucket();
    if (external === null || f.size === 0 || f.size > (await maxFileBytes())) return null;
    // Files go to object storage, encrypted here first; the record only points at them.
    if (external) {
      const id = crypto.randomUUID();
      if (!(await toBucket(id, f))) return null;
      return create({ type: "file", name: f.name || "file", mime: f.type || "application/octet-stream", size: f.size, data: "", ext: true, created: Date.now() }, id);
    }
    const rec = await readFile(f);
    return rec ? create({ ...rec, created: Date.now() }) : null;
  }

  /** A PDF as a reader page: the bytes are one record, the page holds the marks. */
  async function createPdfPage(f: File, notebook = ""): Promise<string | null> {
    const file = await createFile(f);
    if (!file) return null;
    return createPage(notebook, f.name.replace(/\.pdf$/i, ""), serializePdf({ v: 1, file, marks: [] }), "pdf");
  }

  /** The reader page for a file already stored, made on first use. */
  const pdfPageFor = (file: string, title: string): string => {
    const have = [...entries.current.values()].filter(isPage).find((p) => !p.data.trash && p.data.kind === "pdf" && parsePdf(p.data.body).file === file);
    return have ? have.id : createPage("", title.replace(/\.pdf$/i, ""), serializePdf({ v: 1, file, marks: [] }), "pdf");
  };

  return { remove, createFile, createPdfPage, pdfPageFor, createImage, readPicture };
}
