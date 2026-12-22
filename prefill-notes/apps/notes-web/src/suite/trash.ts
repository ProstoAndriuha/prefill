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
