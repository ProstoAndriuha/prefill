import type { Dispatch, RefObject, SetStateAction } from "react";
import { bookKey, type RecordRow } from "./books/model";
import { removeReading, remove, bytes, upload, isFile, type Item, type Data, type Link } from "./storage";
import { local } from "./local";
import { confirmRecursiveTrash, planRecursiveRestore, planRecursiveTrash } from "./trash";
import { message } from "./useSuitePersistence";

type Options = {
  userId: string;
  items: Item[];
  refs: Map<string, Link[]>;
  readings: RecordRow[];
  generation: RefObject<number>;
  list: Dispatch<SetStateAction<Item[]>>;
  setChecked: Dispatch<SetStateAction<Set<string>>>;
  selected: string;
  pick: (id: string) => void;
  closeFile: () => void;
  askConfirm: (message: string, label?: string) => Promise<boolean>;
  save: (item: Item) => Promise<Item>;
  saveMany: (items: Item[]) => Promise<void>;
  replace: (item: Item) => void;
  usage: () => Promise<void>;
  report: (text: string, fraction?: number) => void;
  say: (text: string) => void;
  fail: (text: string) => void;
};

export function useSuiteFileActions({
  userId, items, refs, readings, generation, list, setChecked, selected, pick, closeFile,
  askConfirm, save, saveMany, replace, usage, report, say, fail,
}: Options) {
  function usedIn(i: Item): Link[] {
    const out = (refs.get(i.id) ?? []).filter((x) => x.app !== "drive");
    for (const v of items)
      if (v.data.links?.includes(i.id) && (v.data.type === "docs" || v.data.type === "sheets")) out.push({ app: v.data.type, name: v.data.name, id: v.id });
    return [...new Map(out.map((link) => [link.app + link.id, link])).values()];
  }
  async function trash(i: Item, confirm = true) {
    if (i.data.driveTrash) {
      const toRestore = planRecursiveRestore(items, [i]);
      pick("");
      await saveMany(toRestore.map((entry) => ({ ...entry, data: { ...entry.data, driveTrash: undefined } })));
      say(toRestore.length > 1 ? `Restored ${toRestore.length} items` : "Restored");
      return;
    }
    const plan = planRecursiveTrash(items, [i]);
    const ok = !confirm
      ? true
      : await confirmRecursiveTrash(
          plan.items,
          plan.folderCount,
          plan.descendantCount,
          (entry) => ({ name: entry.data.name, references: usedIn(entry) }),
          (msg) => askConfirm(msg, "Move to Trash"),
          async (targets) => {
            const stamp = Date.now();
            await saveMany(targets.map((entry) => ({ ...entry, data: { ...entry.data, driveTrash: stamp } })));
          },
        );
    if (!confirm && ok) {
      const stamp = Date.now();
      await saveMany(plan.items.map((entry) => ({ ...entry, data: { ...entry.data, driveTrash: stamp } })));
    }
    if (ok) {
      pick("");
      if (plan.items.length > 1) say(`Moved ${plan.items.length} items to Trash`);
    }
  }
  async function duplicateItem(item: Item) {
    const d = item.data;
    if (d.type === "folder") return;
    const copyName = "Copy of " + (d.name || "Untitled");
    const now = Date.now();
    say(`Creating ${copyName}…`);
    if (isFile(item)) {
      const raw = await bytes(item);
      const copyFile = new File([raw as BlobPart], copyName, { type: d.mime || "application/octet-stream" });
      const created = await upload(copyFile, d.parent ?? "", userId, report);
      replace(created);
      await usage().catch(() => {});
      say(`Created ${copyName}`);
      return;
    }
    const cloned: Data = {
      ...d,
      name: copyName,
      created: now,
      updated: now,
      star: undefined,
      driveTrash: undefined,
      document: d.document ? structuredClone(d.document) : undefined,
      tabs: d.tabs ? structuredClone(d.tabs) : undefined,
      links: d.links ? [...d.links] : undefined,
    };
    await save({ id: crypto.randomUUID(), source: "drive", version: 0, data: cloned });
    say(`Created ${copyName}`);
  }
  async function deleteForeverBatch(targets: Item[], confirmMessage?: string) {
    if (!targets.length) return;
    if (confirmMessage && !(await askConfirm(confirmMessage, "Delete permanently"))) return;
    const deletedIds = new Set<string>();
    const failures: string[] = [];
    for (const target of targets) {
      try {
        await remove(target);
        for (const row of readings.filter((r) => r.data.file === bookKey(target))) {
          await removeReading(row);
          await local.remove("books:" + userId + ":" + row.id);
        }
        await local.remove("books:" + userId + ":download:" + bookKey(target));
        await local.remove("books:" + userId + ":download:" + bookKey(target) + ":meta");
        deletedIds.add(target.id);
      } catch (e) {
        failures.push(`${target.data.name}: ${message(e)}`);
      }
    }
    if (deletedIds.size) {
      generation.current++;
      list((old) => old.filter((i) => !deletedIds.has(i.id)));
      setChecked((prev) => {
        const next = new Set(prev);
        for (const id of deletedIds) next.delete(id);
        return next;
      });
      if (deletedIds.has(selected)) closeFile();
      await usage().catch(() => {});
      say(deletedIds.size === 1 ? "Deleted permanently" : `Deleted ${deletedIds.size} items permanently`);
    }
    if (failures.length) fail(`Could not delete: ${failures.join(" · ")}`);
  }
  return { usedIn, trash, duplicateItem, deleteForeverBatch };
}
