import type { Backend } from "./useTaskStorage";
import { errorMessage } from "../api";
import { DEFAULT_PREFS, type Entry, type List, type Prefs, type Task } from "./types";
import { PATTERNS, newTask } from "./types";
import { nextOccurrence, reopenOccurrence } from "./recurrence";
import { adoptSections } from "./views";

import { useTaskStorage } from "./useTaskStorage";
export { type Status, type SaveState, type Backend, encrypted } from "./useTaskStorage";

export function useTasks(backend: Backend, onUsage?: (bytes: number) => void) {

  const storage = useTaskStorage(backend, onUsage);
  const {
    state,
    setState,
    entries,
    chains,
    successors,
    spawned,
    pull,
    change,
    create,
    remove,
  } = storage;
  const all = [...entries.current.values()];
  const tasks = all.filter((e): e is Entry<Task> => e.data.type === "task");
  const lists = all.filter((e): e is Entry<List> => e.data.type === "list");
  // One prefs record; if two devices each made one before syncing, the oldest id wins.
  const prefsEntry = all.filter((e): e is Entry<Prefs> => e.data.type === "prefs").sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  const prefs = prefsEntry?.data ?? DEFAULT_PREFS;

  return {
    ...state,
    files: backend.files,
    tasks,
    lists,
    prefs,
    setPrefs: (patch: Partial<Prefs>) => {
      if (prefsEntry) change<Prefs>(prefsEntry.id, patch);
      else create({ ...DEFAULT_PREFS, ...patch });
    },
    retry: () => {
      setState({ status: "loading" });
      pull().then(
        () => setState({ status: "ready" }),
        (e) => setState({ status: "error", error: errorMessage(e) }),
      );
    },
    addTask: (fields: Partial<Task> & { title: string }) => create(newTask(fields)),
    editTask: (id: string, patch: Partial<Task>) => change<Task>(id, patch),
    /**
     * Completing stamps the time; undoing clears it. Finishing a repeating task makes the next
     * one, which takes the repeat with it; undoing straight away takes that one back.
     */
    setDone: (id: string, done: boolean) => {
      const t = entries.current.get(id)?.data;
      if (!t || t.type !== "task") return;
      if (done && t.done === null && t.repeat) {
        const copy = nextOccurrence(t);
        if (!copy) {
          change<Task>(id, { done: Date.now() });
          return;
        }
        const plan = { next: "", copy, repeat: t.repeat, generation: t.repeatGeneration };
        successors.current.set(id, plan);
        spawned.current.set(id, plan);
        // The files go on with the next one, so no two tasks share a stored file.
        change<Task>(id, { done: Date.now(), repeat: null, files: [], repeatGeneration: (t.repeatGeneration ?? 0) + 1 });
        return;
      }
      if (done) {
        change<Task>(id, { done: Date.now() });
        return;
      }
      const made = spawned.current.get(id);
      spawned.current.delete(id);
      if (!made) {
        change<Task>(id, { done: null });
        return;
      }
      // An immediate Undo may precede the child acknowledgement.
      void chains.current.get(id)?.then(async () => {
        const patch = reopenOccurrence(made, entries.current.get(made.next)?.data);
        if (patch.repeat && await remove(made.next, made.copy)) change<Task>(id, patch);
        else change<Task>(id, { done: null });
      });
    },
    expireUndo: (id: string) => spawned.current.delete(id),
    removeTask: async (id: string) => { await remove(id); },
    /**
     * Adds what an export file holds, as new records beside what's here: lists by name (an
     * existing list with the same name is reused), then their tasks. Returns how many tasks.
     */
    importAll: (data: { lists: List[]; listIds: string[]; tasks: Task[] }) => {
      const byName = new Map(lists.map((l) => [l.data.name.trim().toLowerCase(), l.id]));
      const byId = new Map(lists.map((l) => [l.id, l.data]));
      const map = new Map<string, string>();
      const sections = new Map<string, Map<string, string>>();
      let order = Math.max(0, ...lists.map((l) => l.data.order));
      data.lists.forEach((l, i) => {
        const name = l.name.trim().toLowerCase();
        const existing = byName.get(name);
        let id: string;
        if (existing !== undefined) {
          id = existing;
          const dest = byId.get(existing);
          const adopted = adoptSections(l.sections ?? [], dest?.sections ?? []);
          if (adopted.sections.length !== (dest?.sections ?? []).length) {
            change<List>(existing, { sections: adopted.sections });
            if (dest) byId.set(existing, { ...dest, sections: adopted.sections });
          }
          sections.set(data.listIds[i], adopted.map);
        } else {
          id = create({ ...l, sections: l.sections ?? [], order: ++order, created: l.created || Date.now() });
          sections.set(data.listIds[i], new Map((l.sections ?? []).map((s) => [s.id, s.id])));
        }
        byName.set(name, id);
        map.set(data.listIds[i], id);
      });
      // Files are kept per account, so an import keeps their names out rather than point at nothing.
      for (const t of data.tasks) {
        const section = t.section ? sections.get(t.list)?.get(t.section) ?? null : null;
        create(newTask({ ...t, list: map.get(t.list) ?? "", section, files: [] }));
      }
      return data.tasks.length;
    },
    addList: (name: string) => {
      const order = Math.max(0, ...lists.map((l) => l.data.order)) + 1;
      return create({ type: "list", name, pattern: lists.length % PATTERNS.length, order, created: Date.now(), sections: [], layout: "list" });
    },
    renameList: (id: string, name: string) => change<List>(id, { name }),
    editList: (id: string, patch: Partial<List>) => change<List>(id, patch),
    /** Copy a list's layout, sections and open tasks into a new list. */
    duplicateList: (id: string) => {
      const src = lists.find((l) => l.id === id);
      if (!src) return "";
      const now = Date.now();
      const order = Math.max(0, ...lists.map((l) => l.data.order)) + 1;
      const sectionIds = new Map(src.data.sections.map((s) => [s.id, crypto.randomUUID()]));
      const copyId = create({
        ...src.data,
        name: src.data.name ? `${src.data.name} copy` : "Untitled list copy",
        order,
        created: now,
        sections: src.data.sections.map((s) => ({ id: sectionIds.get(s.id)!, name: s.name })),
      });
      for (const t of tasks.filter((t) => t.data.list === id && t.data.done === null))
        create(
          newTask({
            ...t.data,
            list: copyId,
            section: t.data.section ? (sectionIds.get(t.data.section) ?? null) : null,
            files: [],
            created: now,
            updated: now,
            done: null,
          }),
        );
      return copyId;
    },
    /** Deleting a list keeps its tasks: they go back to the Inbox. */
    removeList: async (id: string) => {
      for (const t of tasks) if (t.data.list === id) change<Task>(t.id, { list: "" });
      await remove(id);
    },
  };
}


export type Tasks = ReturnType<typeof useTasks>;
