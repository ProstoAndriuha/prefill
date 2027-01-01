import { journalFileActions } from "./journalFileActions";
import { destinationError } from "./entries";
import { api, errorMessage } from "../api";
import { localDay } from "./look";
import {
  isFile,
  isJournal,
  isPage,
  isSettings,
  DEFAULT_SETTINGS,
  MAX_PRINTS,
  type Entry,
  type FileRec,
  type Journal,
  type Page,
  type Pen,
  type Print,
  type Settings,
  type Stroke,
} from "./types";

import { useJournalStorage, NEW_JOURNAL } from "./useJournalStorage";
export { type Status, type SaveState, type Developing, type AddProblem, NEW_JOURNAL } from "./useJournalStorage";

export function useJournals() {

  const storage = useJournalStorage();
  const {
    state,
    setState,
    entries,
    dirty,
    timers,
    chains,
    developing,
    refused,
    touch,
    pendingRemote,
    uncertain,
    pull,
    flush,
    edit,
    create,
    freeBlob,
  } = storage;
  const createJournal = (pick: Omit<Journal, "type" | "created" | "volume">) => create({ ...NEW_JOURNAL, ...pick, volume: 1, created: Date.now() });
  const editJournal = (id: string, patch: Partial<Omit<Journal, "type" | "created">>) => edit<Journal>(id, (j) => ({ ...j, ...patch }));

  /**
   * The journal to write today's page in, starting from the one picked. If that one is full
   * and today isn't written yet, it moves to the shelf and the next volume starts with the
   * same cover and settings.
   */
  function openForToday(id: string, today = new Date()): string {
    const entry = entries.current.get(id);
    if (!entry || !isJournal(entry)) return id;
    const j = entry.data;
    if (!j.pages || j.shelved) return id;
    const day = localDay(today);
    const days = new Set<string>();
    for (const e of entries.current.values()) if (isPage(e) && !e.data.trashed && e.data.journal === id) days.add(e.data.day);
    if (days.size < j.pages || days.has(day)) return id;
    const next = create({ ...j, volume: j.volume + 1, series: j.series ?? id, shelved: undefined, created: Date.now() });
    editJournal(id, { shelved: Date.now() });
    return next;
  }

  /** Write a day's page: the first change makes the page, later ones edit it. */
  function writePage(journal: string, day: string, patch: { body?: string; pen?: Pen; prints?: Print[]; doodle?: Stroke[]; mood?: string; starred?: boolean }): string {
    const have = pageFor(journal, day);
    if (have) {
      edit<Page>(have.id, (p) => ({ ...p, ...patch, updated: Date.now() }));
      return have.id;
    }
    return create({ type: "page", journal, day, body: "", ...patch, created: Date.now(), updated: Date.now() });
  }

  const pageFor = (journal: string, day: string) =>
    [...entries.current.values()]
      .filter((e): e is Entry<Page> => isPage(e) && !e.data.trashed && e.data.journal === journal && e.data.day === day)
      .sort((a, b) => a.data.created - b.data.created)[0];

  /** Change the prints on a day's page. */
  function setPrints(journal: string, day: string, change: (prints: Print[]) => Print[]) {
    writePage(journal, day, { prints: change(pageFor(journal, day)?.data.prints ?? []) });
  }

  const { addFiles } = journalFileActions({
    entries, developing, create, touch, chains, refused, dirty, setState, pageFor, setPrints,
  });

  /** Take a print off a page. Its file goes too, unless another copy of the page still shows it. */
  function removePrint(journal: string, day: string, file: string) {
    const page = pageFor(journal, day);
    const print = page?.data.prints?.find((p) => p.file === file);
    if (!page || !print || developing.current.has(file)) return;
    edit<Page>(page.id, (p) => ({ ...p, prints: p.prints?.filter((x) => x.file !== file), removed: [...(p.removed ?? []), print] }));
  }
  function restorePrint(id: string, file: string) {
    edit<Page>(id, (p) => {
      const print = p.removed?.find((x) => x.file === file);
      if (!print || (p.prints?.length ?? 0) >= MAX_PRINTS) return p;
      return { ...p, prints: [...(p.prints ?? []), print], removed: p.removed?.filter((x) => x.file !== file) };
    });
  }
  async function discardPrint(id: string, file: string) {
    edit<Page>(id, (p) => ({ ...p, removed: p.removed?.filter((x) => x.file !== file) }));
    await flush(id);
    // The unlinked file stays in Drive.
  }

  /** Delete records. Never-saved ones just disappear. */
  async function remove(ids: string[]) {
    for (const id of ids) {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      await chains.current.get(id); // let an in-flight save land first, so the version is right
      const entry = entries.current.get(id);
      dirty.current.delete(id);
      uncertain.current.delete(id);
      pendingRemote.current.delete(id);
      entries.current.delete(id);
      touch();
      const external = !!entry && isFile(entry) && !!entry.data.ext;
      if (!entry || entry.version === 0) {
        if (external) void freeBlob(id);
        continue;
      }
      try {
        await api.deleteRecord(id, entry.version);
        if (external) void freeBlob(id);
      } catch (e) {
        setState({ save: { kind: "error", message: errorMessage(e) } });
        if (!entries.current.has(id)) entries.current.set(id, entry);
        await pull().catch(() => {});
        return false;
      }
    }
    return true;
  }

  const all = [...entries.current.values()];
  const allJournals = all.filter(isJournal);
  const allPages = all.filter(isPage);
  const journals = allJournals.filter((j) => !j.data.trashed).sort((a, b) => a.data.created - b.data.created);
  const active = new Set(journals.map((j) => j.id));
  const pages = allPages.filter((p) => !p.data.trashed && active.has(p.data.journal));
  const trash = [...allJournals.filter((j) => j.data.trashed), ...allPages.filter((p) => p.data.trashed && active.has(p.data.journal))];
  async function purge(id: string) {
    const item = entries.current.get(id);
    if (!item || !(isJournal(item) || isPage(item)) || !item.data.trashed) return;
    const targets = isPage(item) ? [item] : allPages.filter((p) => p.data.journal === id);
    await flushAll();
    if (dirty.current.size || !item.data.trashed) return;
    await remove([...new Set([...targets.map((p) => p.id), id])]);
  }
  function relocate(id: string, journal: string, day: string, copy: boolean) {
    const source = entries.current.get(id);
    if (!source || !isPage(source) || source.data.trashed) return false;
    if (
      destinationError(
        journals.find((j) => j.id === journal),
        day,
        localDay(new Date()),
        pages,
        copy ? undefined : id,
      )
    )
      return false;
    const next = { ...source.data, journal, day, updated: Date.now() };
    if (copy) create({ ...next, starred: false, removed: undefined, created: Date.now() });
    else edit<Page>(id, () => next);
    return true;
  }
  function restore(id: string, journal?: string, day?: string) {
    const item = entries.current.get(id);
    if (!item) return;
    if (isPage(item)) {
      const issue = destinationError(
        journals.find((j) => j.id === (journal ?? item.data.journal)),
        day ?? item.data.day,
        localDay(new Date()),
        pages,
      );
      if (issue) return issue;
      return edit<Page>(id, (p) => ({ ...p, journal: journal ?? p.journal, day: day ?? p.day, trashed: undefined }));
    }
    edit<Journal | Page>(id, (p) => ({ ...p, trashed: undefined }));
  }
  const files = new Map(all.filter(isFile).map((e) => [e.id, e as Entry<FileRec>]));
  const settingsEntry = all.filter(isSettings).sort((a, b) => b.data.updated - a.data.updated)[0];
  const settings: Settings = { ...DEFAULT_SETTINGS, ...settingsEntry?.data };

  /** Change a setting. The first change makes the settings record. */
  function saveSettings(patch: Partial<Omit<Settings, "type" | "updated">>) {
    if (settingsEntry) edit<Settings>(settingsEntry.id, (s) => ({ ...DEFAULT_SETTINGS, ...s, ...patch, updated: Date.now() }));
    else create({ ...DEFAULT_SETTINGS, ...patch, updated: Date.now() });
  }

  /** Save every waiting change now, before the keys leave memory. */
  async function flushAll() {
    await Promise.all([...dirty.current.keys()].map((id) => flush(id)));
  }

  return {
    ...state,
    journals,
    pages,
    files,
    settings,
    saveSettings,
    flushAll,
    /** How far each new print has developed, by file id. */
    developing: developing.current,
    retry: () => {
      setState({ status: "loading" });
      pull().then(
        () => setState({ status: "ready" }),
        (e) => setState({ status: "error", error: errorMessage(e) }),
      );
    },
    createJournal,
    editJournal,
    openForToday,
    writePage,
    /** A separate page copy for a day (for drafts handed over from Tasks), leaving the day's own page alone. */
    addDraftPage: (journal: string, day: string, body: string) => create({ type: "page", journal, day, body, created: Date.now(), updated: Date.now() }),
    setPrints,
    addFiles,
    removePrint,
    restorePrint,
    discardPrint,
    trash,
    restore,
    purge,
    relocate,
    star: (id: string) => edit<Page>(id, (p) => ({ ...p, starred: !p.starred })),
    moveToTrash: (id: string) => edit<Journal | Page>(id, (p) => ({ ...p, trashed: Date.now() })),
  };
}


export type Journals = ReturnType<typeof useJournals>;
