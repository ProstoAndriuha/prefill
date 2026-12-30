import type { Item } from "../storage.ts";
import { format, matchesView, progress, progressOrder, title, type BooksView, type Reading } from "./model.ts";

export type BookFormatFilter = "" | "PDF" | "EPUB";

export type LibraryFilterOptions = {
  query: string;
  view: BooksView;
  bookFormat: BookFormatFilter;
  sort: string;
};

export function filterLibraryBooks(
  members: readonly Item[],
  getReading: (item: Item) => Reading,
  options: LibraryFilterOptions,
): Item[] {
  const needle = options.query.toLowerCase();
  return members
    .filter((i) => {
      const b = getReading(i);
      return (
        (!options.bookFormat || format(i) === options.bookFormat) &&
        [i.data.name, title(i, b), b.author].join(" ").toLowerCase().includes(needle) &&
        matchesView(options.view, b)
      );
    })
    .sort((a, b) => {
      const readingA = getReading(a);
      const readingB = getReading(b);
      if (options.sort === "Title") return title(a, readingA).localeCompare(title(b, readingB));
      if (options.sort === "Author") {
        const authorA = (readingA.author || "").trim();
        const authorB = (readingB.author || "").trim();
        if (!authorA !== !authorB) return authorA ? -1 : 1;
        return authorA.localeCompare(authorB) || title(a, readingA).localeCompare(title(b, readingB));
      }
      if (options.sort === "Reading progress") {
        return progressOrder({ title: title(a, readingA), reading: readingA }, { title: title(b, readingB), reading: readingB });
      }
      return readingB.opened - readingA.opened;
    });
}

export function pickContinueReading(
  shown: readonly Item[],
  getReading: (item: Item) => Reading,
  options: Pick<LibraryFilterOptions, "view" | "query" | "sort">,
): Item | undefined {
  if (options.view.kind !== "builtin" || options.view.name !== "Library" || options.query || options.sort !== "Recent") {
    return undefined;
  }
  return shown.find((i) => !getReading(i).finished && getReading(i).total);
}

export type BookCardStatus = {
  statusLabel: string;
  downloaded: boolean;
};

export function describeBookStatus(item: Item, reading: Reading, downloads: ReadonlySet<string>, key: string): BookCardStatus {
  const statusLabel = reading.finished ? "Finished" : reading.total ? `${progress(reading)}% read` : format(item);
  return {
    statusLabel,
    downloaded: downloads.has(key),
  };
}
