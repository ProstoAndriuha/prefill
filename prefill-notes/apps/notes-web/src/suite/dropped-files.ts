type DroppedFsEntry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (f: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => { readEntries: (success: (entries: DroppedFsEntry[]) => void, error?: (err: unknown) => void) => void };
};
async function readAllDirectoryEntries(entry: DroppedFsEntry): Promise<DroppedFsEntry[]> {
  const reader = entry.createReader?.();
  if (!reader) return [];
  const all: DroppedFsEntry[] = [];
  for (;;) {
    const batch = await new Promise<DroppedFsEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    all.push(...batch);
  }
  return all;
}
async function collectDroppedEntryFiles(entry: DroppedFsEntry, parentSegments: string[]): Promise<{ file: File; pathSegments: string[] }[]> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
    return [{ file, pathSegments: parentSegments }];
  }
  if (entry.isDirectory) {
    const nextSegments = [...parentSegments, entry.name];
    const entries = await readAllDirectoryEntries(entry);
    const out: { file: File; pathSegments: string[] }[] = [];
    for (const child of entries) out.push(...(await collectDroppedEntryFiles(child, nextSegments)));
    return out;
  }
  return [];
}
export async function extractDroppedFiles(dt: DataTransfer): Promise<{ file: File; pathSegments: string[] }[]> {
  const dtItems = Array.from(dt.items ?? []);
  const entries = dtItems
    .map((item) => (item as DataTransferItem & { webkitGetAsEntry?: () => DroppedFsEntry | null }).webkitGetAsEntry?.() as DroppedFsEntry | null | undefined)
    .filter((entry): entry is DroppedFsEntry => !!entry);
  if (entries.length > 0 && entries.some((e) => e.isDirectory)) {
    const out: { file: File; pathSegments: string[] }[] = [];
    for (const entry of entries) out.push(...(await collectDroppedEntryFiles(entry, [])));
    return out;
  }
  return Array.from(dt.files).map((file) => {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
    const parts = rel ? rel.split("/").filter(Boolean) : [];
    return { file, pathSegments: parts.length > 1 ? parts.slice(0, -1) : [] };
  });
}
