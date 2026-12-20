interface TrashItem {
  id: string;
  data: { type: string; parent?: string; driveTrash?: number };
}

export async function confirmBulkTrash<T>(
  eligible: readonly T[],
  blockedNames: string,
  describe: (item: T) => { name: string; references: { app: string; id: string; name: string }[] },
  confirm: (message: string) => Promise<boolean>,
  trash: (item: T) => Promise<void>,
) {
  if (!eligible.length) return;
  const documents = new Map<string, { name: string; files: Set<string> }>();
  for (const item of eligible) {
    const { name, references } = describe(item);
    for (const reference of references) {
      const key = JSON.stringify([reference.app, reference.id || reference.name]);
      const document = documents.get(key) ?? { name: reference.name, files: new Set<string>() };
      document.files.add(name);
      documents.set(key, document);
    }
  }
  const count = eligible.length;
  const warning = blockedNames ? ` Nonempty folders will stay selected: ${blockedNames}.` : "";
  const affected = [...documents.values()].map(({ name, files }) => `${name} (${[...files].join(", ")})`);
  const references = affected.length ? ` Used in ${affected.join("; ")}.` : "";
  if (!(await confirm(`Move ${count} item${count === 1 ? "" : "s"} to Trash everywhere?${references}${warning}`))) return;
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
