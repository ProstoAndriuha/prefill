import { forgetEmptyProfile, remember, snapshot, restoreSnapshot } from "./offline";
import { api, ApiError, type Me } from "../../api";
import { vault } from "../../crypto/client";
import { local } from "../local";
import { bytes, catalog, checkUpdates, hydrateSourceFromCache, peekCatalog, sources, type Item } from "../storage";
import { bookKey, initial, merge, type Reading, type RecordRow } from "./model";
import type { NotebookFilterState } from "./notebook-filters";

type Draft = { id: string; ciphertext: string };
async function identity(file: string) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("books/" + file));
  const h = Array.from(new Uint8Array(raw), (b) => b.toString(16).padStart(2, "0")).join("");
  return [h.slice(0, 8), h.slice(8, 12), "4" + h.slice(13, 16), "a" + h.slice(17, 20), h.slice(20, 32)].join("-");
}
export class Library {
  items: Item[] = [];
  filters = new Map<string, NotebookFilterState>();
  books = new Map<string, Reading>();
  records = new Map<string, RecordRow>();
  downloads = new Set<string>();
  dirty = new Set<string>();
  error = "";
  ready = false;
  private cursor = 0;
  private refreshing = false;
  private chain = Promise.resolve();
  private timer = 0;
  private prefix: string;
  private change: () => void;
  private usage: (n: number) => void;
  private me: Me;
  constructor(me: Me, change: () => void, usage: (n: number) => void) {
    this.me = me;
    this.prefix = "books:" + me.user.id + ":";
    this.change = change;
    this.usage = usage;
    const warm = sources.map(peekCatalog);
    if (warm[0]) {
      this.cursor = warm[0].since;
      this.items = warm.flatMap((x) => x?.items ?? []).filter((i) => !i.data.driveTrash);
      for (const r of warm[0].readings) {
        this.records.set(r.data.file, r);
        this.books.set(r.data.file, r.data);
      }
      this.ready = true;
    }
  }
  async load() {
    const offline = this.me.plan.id === "offline";
    if (!offline && !this.ready) {
      const cached = await Promise.all(sources.map((s) => hydrateSourceFromCache(s).catch(() => null)));
      if (cached[0]) {
        this.cursor = cached[0].since;
        this.items = cached.flatMap((x) => x?.items ?? []).filter((i) => !i.data.driveTrash);
        for (const r of cached[0].readings) {
          this.records.set(r.data.file, r);
          this.books.set(r.data.file, r.data);
        }
        this.ready = true;
        this.change();
      }
    }
    const [drive, ...others] = offline
      ? [{ items: [] as Item[], readings: [] as RecordRow[], since: 0 }]
      : await Promise.all(
          sources.map(async (source) => {
            try {
              return await catalog(source);
            } catch (e) {
              if (source === "drive") throw e;
              return { items: [], readings: [], since: 0 };
            }
          }),
        );
    this.cursor = drive.since;
    this.items = [drive, ...others].flatMap((x) => x.items).filter((i) => !i.data.driveTrash);
    for (const r of drive.readings) {
      this.records.set(r.data.file, r);
      this.books.set(r.data.file, r.data);
    }
    const keys = await local.keys(this.prefix);
    if (offline) {
      for (const key of keys.map(String).filter((k) => k.startsWith(this.prefix + "download:") && !k.endsWith(":meta"))) {
        const cached = await restoreSnapshot(key);
        if (!cached) continue;
        this.items.push(cached.item);
        if (cached.row) {
          this.records.set(cached.row.data.file, cached.row);
          this.books.set(cached.row.data.file, cached.row.data);
        }
      }
    }
    for (const key of keys) {
      const k = String(key);
      if (k.endsWith(":meta")) continue;
      if (k.startsWith(this.prefix + "download:")) {
        const file = k.slice((this.prefix + "download:").length);
        const cached = await local.get<{ version: number }>(k);
        if (this.items.some((i) => bookKey(i) === file && i.version === cached?.version)) this.downloads.add(file);
        else {
          await local.remove(k);
          await local.remove(k + ":meta");
        }
        continue;
      }
      const draft = await local.get<Draft>(k);
      if (!draft) continue;
      const data = (await vault.openRecords([draft]))[0] as { book: Reading; base: Reading } | null;
      if (!data) continue;
      const file = data.book.file;
      const current = this.books.get(file);
      if (this.items.some((i) => bookKey(i) === file))
        this.update(file, current ? merge(current, data.book, data.base) : data.book);
    }
    if (this.downloads.size && !offline) await remember(this.me);
    if (!offline)
      for (const file of this.downloads) {
        const item = this.items.find((i) => bookKey(i) === file);
        if (item) await snapshot(this.prefix + "download:" + file, item, this.records.get(file));
      }
    this.ready = true;
    this.change();
  }
  async refresh(open: string) {
    if (!this.ready || this.refreshing || !navigator.onLine) return;
    this.refreshing = true;
    try {
      if (!(await checkUpdates("drive", this.cursor))) return;
      const latest = await catalog("drive");
      this.cursor = latest.since;
      const existing = new Map(this.items.map((i) => [bookKey(i), i]));
      const files = latest.items
        .filter((i) => !i.data.driveTrash)
        .map((i) => {
          const old = existing.get(bookKey(i));
          return old?.version === i.version ? old : i;
        });
      this.items = [...files, ...this.items.filter((i) => i.source !== "drive")];
      for (const file of this.downloads)
        if (file.startsWith("drive/") && !files.includes(existing.get(file)!)) {
          this.downloads.delete(file);
          await local.remove(this.prefix + "download:" + file);
          await local.remove(this.prefix + "download:" + file + ":meta");
        }
      for (const row of latest.readings) {
        const file = row.data.file;
        const previous = this.records.get(file);
        if (this.dirty.has(file) || (previous && previous.version >= row.version)) continue;
        this.records.set(file, row);
        const original = this.items.find((i) => bookKey(i) === file);
        if (original && this.downloads.has(file)) await snapshot(this.prefix + "download:" + file, original, row);
        if (open === file && previous) {
          const { page, offset } = previous.data;
          this.books.set(file, { ...row.data, page, offset });
          if (row.data.page !== page || Math.abs(row.data.offset - offset) > 0.05) this.remote = row.data;
        } else this.books.set(file, row.data);
      }
      this.change();
    } finally {
      this.refreshing = false;
    }
  }
  remote?: Reading;
  update(file: string, patch: Partial<Reading>) {
    const book = { ...(this.books.get(file) ?? initial(file)), ...patch };
    this.books.set(file, book);
    this.dirty.add(file);
    this.change();
    this.chain = this.chain
      .then(async () => {
        if (this.books.get(file) !== book) return;
        const id = await identity(file);
        const ciphertext = await vault.sealRecord(id, { book, base: this.records.get(file)?.data ?? initial(file) });
        await local.put(this.prefix + id, { id, ciphertext });
      })
      .catch(() => {
        this.error = "Could not save on this device. Export your notebook.";
        this.change();
      });
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.flush().catch(() => {}), 650);
  }
  async flush() {
    clearTimeout(this.timer);
    this.chain = this.chain
      .then(async () => {
        if (this.dirty.size && this.me.plan.id === "offline") {
          const account = await api.me();
          if (!account || account.user.id !== this.me.user.id)
            throw Error("Reconnect to the account that downloaded these books.");
          this.me = account;
        }
        for (const file of [...this.dirty]) {
          const book = this.books.get(file)!;
          const id = await identity(file);
          const previous = this.records.get(file);
          try {
            const result = await api.putRecord(id, previous?.version ?? 0, await vault.sealRecord(id, book));
            this.records.set(file, { id, version: result.version, data: book });
            this.usage(result.storage_used_bytes);
            const item = this.items.find((i) => bookKey(i) === file);
            if (item && this.downloads.has(file)) await snapshot(this.prefix + "download:" + file, item, this.records.get(file));
            if (this.books.get(file) === book) {
              await local.remove(this.prefix + id);
              if (this.books.get(file) === book) this.dirty.delete(file);
            }
            this.error = "";
          } catch (e) {
            if (e instanceof ApiError && e.status === 409) {
              const latest = (await catalog("drive")).readings.find((x) => x.id === id);
              if (latest) {
                this.records.set(file, latest);
                this.update(file, merge(latest.data, this.books.get(file)!, previous?.data ?? initial(file)));
                continue;
              }
            }
            throw e;
          }
        }
      })
      .catch((e) => {
        this.error =
          e instanceof ApiError && e.status === 413
            ? "Storage full. Export or free space."
            : "Changes pending. Check your connection.";
      })
      .finally(() => this.change());
    await this.chain;
    if (this.dirty.size) throw Error("Pending changes");
  }
  async read(item: Item) {
    const file = bookKey(item);
    if (this.downloads.has(file)) {
      const sealed = (await local.get<{ sealed: Uint8Array }>(this.prefix + "download:" + file))?.sealed;
      const data = sealed && (await vault.openBlob(item.id, sealed));
      if (data) return data;
    }
    return bytes(item);
  }
  async cache(item: Item) {
    const file = bookKey(item),
      key = this.prefix + "download:" + file;
    if (this.downloads.has(file)) {
      await local.remove(key);
      this.downloads.delete(file);
      await local.remove(key + ":meta");
      await forgetEmptyProfile(this.me.user.id);
    } else {
      await this.flush();
      if (!navigator.serviceWorker) throw Error("Offline reading needs service worker support.");
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) =>
          setTimeout(() => reject(Error("Could not prepare offline reading. Check the connection and try again.")), 10000),
        ),
      ]);
      const sealed = await vault.sealBlob(item.id, await bytes(item));
      try {
        await remember(this.me);
        await snapshot(key, item, this.records.get(file));
        await local.put(key, { version: item.version, sealed });
      } catch (error) {
        await local.remove(key + ":meta");
        await forgetEmptyProfile(this.me.user.id);
        throw error;
      }
      this.downloads.add(file);
    }
    this.change();
  }
}
