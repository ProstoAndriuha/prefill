import { pulseReadingElement } from "../../reading-motion";

import { ApiError } from "../../api";

import { upload, write } from "../storage";

import { sameWork, type DiscoveryBook } from "./catalog";

import { title, bookKey } from "./model";

import type { BooksProps } from "./useBooksState";
import type { useBooksState } from "./useBooksState";
import type { useBooksLibrary } from "./useBooksLibrary";

export function useBooksUpload(previous: BooksProps & ReturnType<typeof useBooksState> & ReturnType<typeof useBooksLibrary>) {
  const {
    me,
    lib,
    setView,
    search,
    uploadController,
    decide,
    setRetry,
    setRetryOptions,
    edition,
    fail,
    status,
    folder,
    stop,
    close,
    files,
    folders,
    data,
    open,
  } = previous;
  async function receive(batch: File[], options?: { edition: DiscoveryBook; read: boolean; cover?: string }) {
    close();
    stop.current = false;
    const controller = new AbortController();
    uploadController.current = controller;
    let parent = folder;
    const failures: string[] = [],
      again: File[] = [];
    setRetry([]);
    for (const f of batch) {
      if (stop.current) break;
      if (!/\.(epub|pdf)$/i.test(f.name)) {
        failures.push(f.name + " isn’t a PDF or EPUB.");
        continue;
      }
      const same = lib.items.find((i) => i.data.name === f.name && i.data.size === f.size);
      if (same) {
        const action = await new Promise<"existing" | "both" | "cancel">((resolve) => decide({ name: f.name, resolve }));
        decide(undefined);
        if (action === "cancel") break;
        if (action === "existing") {
          lib.update(bookKey(same), {
            hidden: false,
            ...(options ? { catalogId: options.edition.id, ...(options.cover ? { cover: options.cover } : {}) } : {}),
          });
          if (batch.length === 1 && options?.read !== false) open(same);
          continue;
        }
      }
      try {
        if (parent === "auto") {
          let dir = folders.find((i) => i.data.name === "Books" && !i.data.parent);
          if (!dir) {
            dir = {
              source: "drive",
              id: crypto.randomUUID(),
              version: 0,
              data: { type: "folder", name: "Books", created: Date.now() },
            };
            dir.version = (await write(dir)).version;
            lib.items.push(dir);
          }
          parent = dir.id;
        }
        status("Uploading " + f.name);
        const item = await upload(f, parent, me.user.id, status, controller.signal);
        lib.items.push(item);
        lib.update(bookKey(item), {
          hidden: false,
          ...(options
            ? {
                catalogId: options.edition.id,
                title: options.edition.title,
                author: options.edition.author,
                cover: options.cover,
              }
            : {}),
        });
        if (batch.length === 1 && options?.read !== false) open(item);
        else requestAnimationFrame(() => requestAnimationFrame(() =>
          pulseReadingElement('[data-book-cover="' + CSS.escape(bookKey(item)) + '"]', "duplicate")));
      } catch (e) {
        if (controller.signal.aborted) {
          failures.push("Upload canceled.");
          break;
        }
        again.push(f);
        failures.push(
          f.name +
            " · " +
            (e instanceof ApiError && e.status === 413 ? "Not enough storage. Free up space and retry." : (e as Error).message),
        );
      }
    }
    setView({ kind: "builtin", name: "Library" });
    search("");
    setRetry(again);
    setRetryOptions(again.length ? options : undefined);
    fail(failures.join(" "));
  }
  const savedEdition = edition && files.find((i) => data(i).catalogId === edition.id);
  const similarEdition =
    edition &&
    !savedEdition &&
    files.find((i) => {
      const b = data(i);
      return sameWork({ title: title(i, b), author: b.author || "" }, edition);
    });

  return {
    receive,
    savedEdition,
    similarEdition,
  };
}
