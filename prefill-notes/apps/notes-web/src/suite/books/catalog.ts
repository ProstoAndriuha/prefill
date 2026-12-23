import { freeBooks, type FreeBook } from "./free-books.ts";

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
const retryAfter = new Map<CatalogSource, CatalogError>();
const MAX_AUTO_WAIT = 3000;
const TTL = 5 * 60 * 1000;
const MAX_STALE = 30 * 60 * 1000;

export class CatalogError extends Error {
  readonly retryAt: number;
  readonly rateLimited: boolean;

  constructor(message: string, retryAt = 0, rateLimited = false) {
    super(message);
    this.retryAt = retryAt;
    this.rateLimited = rateLimited;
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
  // The popular shelf may have used this library's current one-second slot.
  // Wait once for a short 429, keeping other libraries independent and available.
  try {
    return await requestPage(options, signal);
  } catch (error) {
    if (signal.aborted || !(error instanceof CatalogError) || !error.rateLimited) throw error;
    const wait = error.retryAt - Date.now();
    if (wait > MAX_AUTO_WAIT) throw error;
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, Math.max(0, wait) + 50);
      signal.addEventListener("abort", cancel, { once: true });
    });
    // Recheck cache and source cooldown, even if another request extended it.
    return requestPage(options, signal);
  }
}

async function requestPage(options: SearchOptions, signal: AbortSignal): Promise<SearchPage> {
  signal.throwIfAborted();
  const key = JSON.stringify(options);
  const entry = pages.get(key);
  const now = Date.now();
  const cached = entry && now - entry.expires < MAX_STALE ? entry : undefined;
  if (entry && !cached) pages.delete(key);
  if (cached && cached.expires > now) return cached.page;
  const retry = retryAfter.get(options.source);
  if (retry && retry.retryAt > now) {
    if (cached) return cached.page;
    throw retry;
  }
  retryAfter.delete(options.source);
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
      signal.throwIfAborted();
      const header = response.headers.get("retry-after")?.trim();
      const seconds = header && /^\d+$/.test(header) ? Number(header) : body.retry_after_secs;
      const delay = header && !/^\d+$/.test(header) ? Date.parse(header) - Date.now() : Number(seconds) * 1000;
      const limited = response.status === 429;
      const retryAt = limited || response.status >= 500
        ? Date.now() + Math.max(1000, Number.isFinite(delay) ? delay : 30000)
        : 0;
      const error = new CatalogError(
        limited ? "This library is receiving too many requests." : "This library is unavailable right now.",
        retryAt,
        limited,
      );
      if (retryAt) {
        const existing = retryAfter.get(options.source);
        if (!existing || existing.retryAt < retryAt) retryAfter.set(options.source, error);
        if (cached) return cached.page;
        throw retryAfter.get(options.source)!;
      }
      throw error;
    }
    const page = (await response.json()) as SearchPage;
    if (!Array.isArray(page.books)) throw new CatalogError("The library returned an invalid response.");
    if (pages.size >= 150) pages.delete(pages.keys().next().value!);
    pages.set(key, { expires: Date.now() + TTL, page });
    return page;
  } catch (error) {
    if (signal.aborted) throw error;
    if (cached) return cached.page;
    if (error instanceof CatalogError) throw error;
    throw new CatalogError("Could not connect to this library.");
  }
}
