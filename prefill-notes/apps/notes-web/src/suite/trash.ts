interface TrashItem {
  id: string;
  data: { type: string; parent?: string; driveTrash?: number };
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
