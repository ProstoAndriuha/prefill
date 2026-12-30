interface TrashItem {
  id: string;
  data: { type: string; parent?: string; driveTrash?: number };
}

/** Collect all descendants of `rootId` (cycle-safe) matching an optional predicate. */
export function collectDescendants<T extends TrashItem>(
  items: readonly T[],
  rootId: string,
  predicate?: (item: T) => boolean,
): T[] {
  const byParent = new Map<string, T[]>();
  for (const item of items) {
    const parent = item.data.parent ?? "";
    if (!parent) continue;
    const list = byParent.get(parent);
    if (list) list.push(item);
    else byParent.set(parent, [item]);
  }
  const seen = new Set<string>([rootId]);
  const stack = [...(byParent.get(rootId) ?? [])];
  const out: T[] = [];
  while (stack.length) {
    const current = stack.pop()!;
    if (seen.has(current.id)) continue;
    seen.add(current.id);
    if (!predicate || predicate(current)) out.push(current);
    const children = byParent.get(current.id);
    if (children) stack.push(...children);
  }
  return out;
}

/**
 * Plan a recursive soft-trash for a selection of untrashed items.
 * Folders pull in all non-trashed descendants, deduplicated across the selection.
 */
export function planRecursiveTrash<T extends TrashItem>(items: readonly T[], selection: readonly T[]) {
  const result: T[] = [];
  const included = new Set<string>();
  const selectedIds = new Set(selection.map((i) => i.id));
  let folderCount = 0;
  let descendantCount = 0;

  for (const item of selection) {
    if (item.data.driveTrash) continue;
    if (!included.has(item.id)) {
      included.add(item.id);
      result.push(item);
    }
    if (item.data.type === "folder") {
      folderCount++;
      const descendants = collectDescendants(items, item.id, (d) => !d.data.driveTrash);
      for (const d of descendants) {
        if (!included.has(d.id)) {
          included.add(d.id);
          result.push(d);
          if (!selectedIds.has(d.id)) descendantCount++;
        }
      }
    }
  }
  return { items: result, folderCount, descendantCount };
}

/**
 * Plan a recursive restore for a selection of trashed items.
 * Trashed folders restore descendants that were trashed with the same `driveTrash` timestamp,
 * leaving items that were trashed independently earlier in Trash.
 */
export function planRecursiveRestore<T extends TrashItem>(items: readonly T[], selection: readonly T[]): T[] {
  const result: T[] = [];
  const included = new Set<string>();
  for (const item of selection) {
    if (!item.data.driveTrash) continue;
    if (!included.has(item.id)) {
      included.add(item.id);
      result.push(item);
    }
    if (item.data.type === "folder") {
      const stamp = item.data.driveTrash;
      const descendants = collectDescendants(items, item.id, (d) => d.data.driveTrash === stamp);
      for (const d of descendants) {
        if (!included.has(d.id)) {
          included.add(d.id);
          result.push(d);
        }
      }
    }
  }
  return result;
}

export async function confirmRecursiveTrash<T>(
  targets: readonly T[],
  folderCount: number,
  descendantCount: number,
  describe: (item: T) => { name: string; references: { app: string; id: string; name: string }[] },
  confirm: (message: string) => Promise<boolean>,
  trashAll: (items: readonly T[]) => Promise<void>,
) {
  if (!targets.length) return false;
  const documents = new Map<string, { name: string; files: Map<string, number> }>();
  for (const item of targets) {
    const { name, references } = describe(item);
    for (const reference of references) {
      const key = JSON.stringify([reference.app, reference.id || reference.name]);
      const document = documents.get(key) ?? { name: reference.name, files: new Map<string, number>() };
      document.files.set(name, (document.files.get(name) ?? 0) + 1);
      documents.set(key, document);
    }
  }
  const lines: string[] = [];
  if (folderCount === 1 && targets.length === 1 + descendantCount && descendantCount > 0) {
    const { name } = describe(targets[0]);
    lines.push(`Move “${name}” and ${descendantCount} item${descendantCount === 1 ? "" : "s"} inside to Trash?`);
  } else if (descendantCount > 0) {
    lines.push(`Move ${targets.length} items to Trash everywhere (including ${descendantCount} item${descendantCount === 1 ? "" : "s"} inside folders)?`);
  } else {
    const count = targets.length;
    lines.push(`Move ${count} item${count === 1 ? "" : "s"} to Trash everywhere?`);
  }
  if (documents.size) lines.push("", "Used in:");
  for (const { name, files } of documents.values()) {
    const names = [...files].map(([file, total]) => total > 1 ? `${file} ×${total}` : file);
    lines.push(`• ${name} (${names.join(", ")})`);
  }
  if (!(await confirm(lines.join("\n")))) return false;
  await trashAll(targets);
  return true;
}

export async function confirmBulkTrash<T>(
  eligible: readonly T[],
  blockedNames: string,
  describe: (item: T) => { name: string; references: { app: string; id: string; name: string }[] },
  confirm: (message: string) => Promise<boolean>,
  trash: (item: T) => Promise<void>,
) {
  if (!eligible.length) return;
  const documents = new Map<string, { name: string; files: Map<string, number> }>();
  for (const item of eligible) {
    const { name, references } = describe(item);
    for (const reference of references) {
      const key = JSON.stringify([reference.app, reference.id || reference.name]);
      const document = documents.get(key) ?? { name: reference.name, files: new Map<string, number>() };
      document.files.set(name, (document.files.get(name) ?? 0) + 1);
      documents.set(key, document);
    }
  }
  const count = eligible.length;
  const lines = [`Move ${count} item${count === 1 ? "" : "s"} to Trash everywhere?`];
  if (documents.size) lines.push("", "Used in:");
  for (const { name, files } of documents.values()) {
    const names = [...files].map(([file, total]) => total > 1 ? `${file} ×${total}` : file);
    lines.push(`• ${name} (${names.join(", ")})`);
  }
  if (blockedNames) lines.push("", `Nonempty folders will stay selected: ${blockedNames}.`);
  if (!(await confirm(lines.join("\n")))) return;
  for (const item of eligible) await trash(item);
}

/** Keep folders containing any untrashed item, even a child in the same selection. */
export function planBulkTrash<T extends TrashItem>(items: readonly T[], selection: readonly T[]) {
  const nonempty = new Set(items.filter((i) => !i.data.driveTrash).map((i) => i.data.parent));
  const eligible: T[] = [];
  const blocked: T[] = [];
  for (const i of selection) {
    if (i.data.type === "folder" && nonempty.has(i.id)) blocked.push(i);
    else eligible.push(i);
  }
  return { eligible, blocked };
}
