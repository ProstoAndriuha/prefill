import type { Mark } from "./model.ts";

export type NotebookExportRow = {
  m: Mark;
  bookKey: string;
  name: string;
};

export type ExportSelectionState = {
  selectedCount: number;
  matchingSelectedCount: number;
  exportableCount: number;
  canExport: boolean;
  statusText: string | null;
};

export function describeExportSelection(
  rows: readonly NotebookExportRow[],
  chosen: readonly string[],
): ExportSelectionState {
  const selectedCount = chosen.length;
  if (!selectedCount) {
    return {
      selectedCount: 0,
      matchingSelectedCount: 0,
      exportableCount: rows.length,
      canExport: rows.length > 0,
      statusText: null,
    };
  }
  const selectedIds = new Set(chosen);
  const matchingSelectedCount = rows.filter(({ m }) => selectedIds.has(m.id)).length;
  const statusText =
    matchingSelectedCount === 0
      ? `0 of ${selectedCount} selected match the current filters.`
      : `${matchingSelectedCount} of ${selectedCount} selected match the current filters.`;
  return {
    selectedCount,
    matchingSelectedCount,
    exportableCount: matchingSelectedCount,
    canExport: matchingSelectedCount > 0,
    statusText,
  };
}

export function buildNotebookExport(
  rows: readonly NotebookExportRow[],
  chosen: readonly string[],
  options: { json: boolean; includeNotes: boolean; origin: string },
): { count: number; text: string } | null {
  const selectedIds = chosen.length ? new Set(chosen) : null;
  const matched = selectedIds ? rows.filter(({ m }) => selectedIds.has(m.id)) : rows;
  if (!matched.length) return null;

  const entries = matched.map(({ m, name, bookKey }) => ({
    ...m,
    before: undefined,
    segments: m.segments?.map(({ before: _before, after: _after, ...rest }) => rest),
    note: options.includeNotes ? m.note : undefined,
    sketch: options.includeNotes ? m.sketch : undefined,
    title: name,
    url: options.origin + "/books/read/" + bookKey + "#" + m.id,
  }));

  const text = options.json
    ? JSON.stringify(entries, null, 2)
    : entries
        .map(
          (e) =>
            "### [" +
            e.title +
            " · " +
            (e.page + 1) +
            "](" +
            e.url +
            ")\n\n" +
            [e.kind, e.quote && "> " + e.quote, e.note, e.tags].filter(Boolean).join("\n\n"),
        )
        .join("\n\n");

  return { count: entries.length, text };
}
