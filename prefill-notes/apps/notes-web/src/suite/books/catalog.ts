import { freeBooks, type FreeBook } from "./free-books";

export const sources = ["gutenberg", "openlibrary", "standard"] as const;
export type CatalogSource = (typeof sources)[number];
export const sourceNames: Record<CatalogSource, string> = {
  gutenberg: "Project Gutenberg",
  openlibrary: "Open Library",
  standard: "Standard Ebooks",
};

export type DiscoveryBook = FreeBook & {
  provider?: CatalogSource;
  remoteId?: string;
  canRead?: boolean;
  coverUrl?: string;
};
export type SearchPage = { books: unknown[]; next_page: number | null; source: string };
export type SearchOptions = {
  source: CatalogSource;
  q: string;
  page: number;
  language: string;
  genre: string;
  sort: "popular" | "new";
};
type CachedPage = { expires: number; page: SearchPage };
const pages = new Map<string, CachedPage>();
const retryAfter = new Map<CatalogSource, number>();
const TTL = 5 * 60 * 1000;
const MAX_STALE = 30 * 60 * 1000;

export class CatalogError extends Error {
  constructor(
    message: string,
    readonly retryAt = 0,
  ) {
    super(message);
  }
}

function httpsUrl(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function normalizeTitle(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}
export function normalizeAuthor(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .sort()
    .join(" ");
}
export function sameWork(a: Pick<DiscoveryBook, "title" | "author">, b: Pick<DiscoveryBook, "title" | "author">) {
  return (
    !!a.author &&
    !!b.author &&
    normalizeTitle(a.title) === normalizeTitle(b.title) &&
    normalizeAuthor(a.author) === normalizeAuthor(b.author)
  );
}

export function decodeBook(value: unknown, source: CatalogSource, genre = ""): DiscoveryBook | undefined {
  if (!value || typeof value !== "object") return;
  const b = value as Record<string, unknown>;
  if (typeof b.id !== "string" || !b.id || b.id.length > 180 || typeof b.title !== "string" || !b.title.trim()) return;
  // A bundled Standard Ebooks repository is the same edition as its live entry.
  // Keep its stable catalog ID so a saved copy can be reopened without reimporting.
  if (source === "standard" && b.can_read === true) {
    const bundled = freeBooks.find((book) => book.id === b.id);
    if (bundled) return bundled;
  }
  const title = b.title.trim().slice(0, 350);
  const author = typeof b.author === "string" && b.author.trim() ? b.author.trim().slice(0, 250) : "Unknown author";
  const canRead = b.can_read === true;
  const coverUrl =
    typeof b.cover === "string" &&
    /^\/drive\/api\/books\/cover\/(gutenberg|openlibrary|standard)\/[a-zA-Z0-9_.%-]+$/.test(b.cover)
      ? b.cover
      : undefined;
  return {
    id: source + ":" + b.id,
    provider: source,
    remoteId: b.id,
    canRead,
    title,
    author,
    category: genre || (canRead ? "Free ebook" : "Library catalog"),
    description:
      typeof b.description === "string"
        ? b.description
            .replace(/<[^>]*>/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 1600)
        : "",
    language: typeof b.language === "string" ? b.language : "",
    sourceName: sourceNames[source],
    sourceUrl: httpsUrl(b.source_url),
    file: canRead ? "/drive/api/books/file/" + source + "/" + encodeURIComponent(b.id) : "",
    coverUrl,
    license: "Availability and copyright vary by country. Check the source terms.",
  };
}

export async function searchCatalog(options: SearchOptions, signal: AbortSignal): Promise<SearchPage> {
  const key = JSON.stringify(options);
  const entry = pages.get(key);
  const now = Date.now();
  const cached = entry && now - entry.expires < MAX_STALE ? entry : undefined;
  if (entry && !cached) pages.delete(key);
  if (cached && cached.expires > now) return cached.page;
  const retry = retryAfter.get(options.source) || 0;
  if (retry > now) {
    if (cached) return cached.page;
    throw new CatalogError(sourceNames[options.source] + " is temporarily busy.", retry);
  }
  const query = new URLSearchParams({
    source: options.source,
    q: options.q,
    page: String(options.page),
    language: options.language,
    genre: options.genre,
    sort: options.sort,
  });
  try {
    const response = await fetch("/drive/api/books/search?" + query, {
      signal,
      credentials: "same-origin",
      headers: { "x-prefill-app": "drive" },
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { retry_after_secs?: number; error?: string };
      const seconds = Math.max(1, Math.min(3600, Number(response.headers.get("retry-after")) || body.retry_after_secs || 30));
      const retryAt = response.status === 429 || response.status >= 500 ? Date.now() + seconds * 1000 : 0;
      if (retryAt) retryAfter.set(options.source, retryAt);
      if (cached && retryAt) return cached.page;
      throw new CatalogError(
        response.status === 429 ? "This library is receiving too many requests." : "This library is unavailable right now.",
        retryAt,
      );
    }
    const page = (await response.json()) as SearchPage;
    if (!Array.isArray(page.books)) throw new CatalogError("The library returned an invalid response.");
    if (pages.size >= 150) pages.delete(pages.keys().next().value!);
    pages.set(key, { expires: Date.now() + TTL, page });
    retryAfter.delete(options.source);
    return page;
  } catch (error) {
    if (signal.aborted) throw error;
    if (cached) return cached.page;
    if (error instanceof CatalogError) throw error;
    throw new CatalogError("Could not connect to this library.");
  }
}
