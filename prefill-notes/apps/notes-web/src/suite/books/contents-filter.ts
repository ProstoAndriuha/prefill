export type OutlineEntry = {
  title: string;
  level: number;
  page: number;
};

export type FilteredPageEntry = {
  label: string;
  page: number;
};

export type FilteredOutlineEntry = OutlineEntry & {
  index: number;
};

export function normalizeContentsQuery(query: string): string {
  return query.trim().toLowerCase();
}

export function filterPageLabels(
  labels: readonly string[],
  query: string,
): FilteredPageEntry[] {
  const needle = normalizeContentsQuery(query);
  const out: FilteredPageEntry[] = [];
  for (let page = 0; page < labels.length; page++) {
    const label = labels[page];
    if (!needle || label.toLowerCase().includes(needle)) {
      out.push({ label, page });
    }
  }
  return out;
}

export function filterOutlineEntries(
  outline: readonly OutlineEntry[],
  query: string,
): FilteredOutlineEntry[] {
  const needle = normalizeContentsQuery(query);
  const out: FilteredOutlineEntry[] = [];
  for (let index = 0; index < outline.length; index++) {
    const entry = outline[index];
    if (!needle || entry.title.toLowerCase().includes(needle)) {
      out.push({ ...entry, index });
    }
  }
  return out;
}
