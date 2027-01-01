import { useEffect, type RefObject } from "react";
import { retention, trashGroups } from "./tree";
import { isFile, isNotebook, isPage, isPicture, type Entry, type Notebook, type Page } from "./types";
import type { noteEdits, noteAttachments } from "./store.actions";
import type { Status } from "./store";

type CollectionContext = {
  entries: RefObject<Map<string, Entry>>;
  pixels: RefObject<Map<string, string>>;
  fetching: RefObject<Map<string, Promise<void>>>;
  unfetched: RefObject<Set<string>>;
  reportedOpen: RefObject<boolean>;
  state: { status: Status };
  readPicture: ReturnType<typeof noteAttachments>["readPicture"];
  edit: ReturnType<typeof noteEdits>["edit"];
  remove: ReturnType<typeof noteAttachments>["remove"];
};

export function useNoteCollections(context: CollectionContext) {
  const { entries, pixels, fetching, unfetched, reportedOpen, state, readPicture, edit, remove } = context;
  const all = [...entries.current.values()];
  const allPages = all.filter(isPage);
  const folders = all.filter(isNotebook);
  const trash = trashGroups([...folders, ...allPages]);
  const notebooks = folders.filter((e) => !e.data.trash).sort((a, b) => a.data.created - b.data.created);
  const pages = allPages.filter((e) => !e.data.trash);
  function moveToTrash(ids: string[], name: string) {
    const mark = { group: crypto.randomUUID(), at: Date.now(), name };
    for (const id of ids) edit<Page | Notebook>(id, (data) => ({ ...data, trash: mark }));
    return mark.group;
  }
  function restore(group: string) {
    for (const { id, data } of entries.current.values()) {
      if ((data.type === "page" || data.type === "notebook") && data.trash?.group === group)
        edit<Page | Notebook>(id, (item) => ({ ...item, trash: undefined }));
    }
  }
  function purge(group: string) {
    const ids = [...entries.current.values()]
      .filter(({ data }) => (data.type === "page" || data.type === "notebook") && data.trash?.group === group)
      .map((e) => e.id);
    return remove(ids, group);
  }
  // Expire on a successful sync. Only delete records that still have this exact trash mark.
  const expired =
    state.status === "ready" && !reportedOpen.current
      ? trash
          .filter((g) => Date.now() - g.at >= retention)
          .map((g) => g.id)
          .join(",")
      : "";
  useEffect(() => {
    if (expired) for (const group of expired.split(",")) void purge(group);
  }, [expired]);
  const images = new Map(all.filter(isPicture).map((e) => [e.id, e.data.ext ? { ...e, data: { ...e.data, data: pixels.current.get(e.id) ?? "" } } : e]));
  const files = new Map(all.filter(isFile).map((e) => [e.id, e]));

  useEffect(() => {
    for (const e of entries.current.values()) {
      if (isPicture(e) && e.data.ext && !pixels.current.has(e.id) && !fetching.current.has(e.id) && !unfetched.current.has(e.id)) void readPicture(e.id);
    }
  });

  return { notebooks, pages, images, files, trash, moveToTrash, restore, purge };
}
