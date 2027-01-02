
import { useEffect, useRef, useState } from "react";
import { BASE } from "../../base";

import { sameWork, type CatalogSource, type DiscoveryBook } from "./catalog";

import { BookCoverImage } from "./CoverArt";
import "./discover.css";

export function LibraryIllustration() {
  return (
    <svg className="bkd-library-art" viewBox="0 0 180 126" aria-hidden="true">
      <ellipse cx="90" cy="112" rx="69" ry="7" fill="var(--color-hair)" opacity=".55" />
      <g transform="rotate(-12 55 70)">
        <rect x="35" y="25" width="32" height="81" rx="4" fill="var(--brand)" />
        <path d="M42 35h18M42 40h13M42 94h18" stroke="var(--brand-ink)" strokeWidth="2" strokeLinecap="round" opacity=".65" />
      </g>
      <rect x="64" y="15" width="38" height="91" rx="5" fill="var(--color-muted)" />
      <path d="M72 27h22M72 32h16M72 94h22" stroke="var(--color-paper)" strokeWidth="2" strokeLinecap="round" opacity=".7" />
      <g transform="rotate(12 122 75)">
        <rect x="104" y="34" width="33" height="72" rx="4" fill="var(--color-hair)" />
        <path d="M111 45h19M111 51h13M111 94h19" stroke="var(--color-muted)" strokeWidth="2" strokeLinecap="round" opacity=".65" />
      </g>
    </svg>
  );
}

export const coverQueue = new Map<CatalogSource, Promise<void>>();

export const lastCover = new Map<CatalogSource, number>();

export const coverCache = new Map<string, Blob>();

export const missingCovers = new Map<string, number>();

export let coverBytes = 0;

export const MAX_COVER_BYTES = 16 * 1024 * 1024;

export function cachedCover(url: string) {
  const blob = coverCache.get(url);
  if (blob) {
    coverCache.delete(url);
    coverCache.set(url, blob);
  }
  return blob;
}

export function rememberCover(url: string, blob: Blob) {
  if (blob.size > 2 * 1024 * 1024) return;
  const old = coverCache.get(url);
  if (old) {
    coverBytes -= old.size;
    coverCache.delete(url);
  }
  coverCache.set(url, blob);
  coverBytes += blob.size;
  while (coverBytes > MAX_COVER_BYTES || coverCache.size > 256) {
    const key = coverCache.keys().next().value!;
    coverBytes -= coverCache.get(key)!.size;
    coverCache.delete(key);
  }
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function queueCover(source: CatalogSource, signal: AbortSignal, needed: () => boolean, action: () => Promise<void>) {
  const next = (coverQueue.get(source) || Promise.resolve()).then(async () => {
    if (signal.aborted || !needed()) return;
    const wait = Math.max(0, (lastCover.get(source) || 0) + 1100 - Date.now());
    if (wait) await sleep(wait);
    if (signal.aborted || !needed()) return;
    lastCover.set(source, Date.now());
    await action();
  });
  coverQueue.set(
    source,
    next.catch(() => {}),
  );
  return next;
}

export function ProxyCover({ url, source, failed }: { url: string; source: CatalogSource; failed: () => void }) {
  const element = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl = "";
    let observer: IntersectionObserver | undefined;
    const show = (blob: Blob) => {
      if (abort.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    };
    const load = async () => {
      const existing = cachedCover(url);
      if (existing) {
        show(existing);
        return;
      }
      if ((missingCovers.get(url) || 0) > Date.now()) {
        failed();
        return;
      }
      let retryDelay = 2500;
      for (let attempt = 0; attempt < 3 && !abort.signal.aborted; attempt++) {
        if (attempt) await sleep(retryDelay);
        if (abort.signal.aborted) return;
        try {
          await queueCover(
            source,
            abort.signal,
            () => !coverCache.has(url),
            async () => {
              const response = await fetch(url, {
                signal: abort.signal,
                credentials: "same-origin",
                headers: { "x-prefill-app": "drive" },
              });
              if (response.status >= 400 && response.status < 500 && response.status !== 429) {
                if (missingCovers.size >= 256) missingCovers.delete(missingCovers.keys().next().value!);
                missingCovers.set(url, Date.now() + 5 * 60 * 1000);
                throw Error("Missing cover");
              }
              if (!response.ok) {
                retryDelay = Math.max(
                  2500 * (attempt + 1),
                  Math.min(30000, (Number(response.headers.get("retry-after")) || 0) * 1000),
                );
                throw Error("Cover unavailable");
              }
              const blob = await response.blob();
              if (!blob.type.startsWith("image/") || blob.size > 2 * 1024 * 1024) throw Error("Invalid cover");
              rememberCover(url, blob);
            },
          );
          if (abort.signal.aborted) return;
          const blob = cachedCover(url);
          if (blob) {
            show(blob);
            return;
          }
        } catch {
          if (abort.signal.aborted) return;
          if (missingCovers.has(url)) break;
        }
      }
      if (!abort.signal.aborted) failed();
    };
    if (typeof IntersectionObserver === "undefined") void load();
    else {
      observer = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) {
            observer?.disconnect();
            void load();
          }
        },
        { rootMargin: "180px" },
      );
      if (element.current) observer.observe(element.current);
    }
    return () => {
      abort.abort();
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // The parent resets the component when the cover URL changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, source]);
  return (
    <div className="bkd-cover-fetch" ref={element}>
      {src && <img src={src} alt="" data-cover-art="edition" onError={failed} />}
    </div>
  );
}

export function EditionCover({ book }: { book: DiscoveryBook }) {
  const [failed, fail] = useState(false);
  const src = book.cover ? BASE + book.cover : "";
  useEffect(() => fail(false), [src, book.coverUrl]);
  return (
    <div className="bkd-cover" aria-hidden="true">
      <BookCoverImage title={book.title} author={book.author} category={book.category} src={src} />
      {!src && book.coverUrl && book.provider && !failed && (
        <ProxyCover key={book.coverUrl} url={book.coverUrl} source={book.provider} failed={() => fail(true)} />
      )}
    </div>
  );
}

export const libraries = [
  { name: "Project Gutenberg", detail: "Public domain ebooks", url: "https://www.gutenberg.org/" },
  { name: "Standard Ebooks", detail: "Carefully formatted classics", url: "https://standardebooks.org/" },
  { name: "Open Library", detail: "Browse and borrow books", url: "https://openlibrary.org/" },
];

export const genres = [
  "Adventure",
  "Drama",
  "Fantasy",
  "Gothic",
  "History",
  "Mystery",
  "Nature",
  "Philosophy",
  "Poetry",
  "Romance",
  "Science fiction",
];

export const languages = [
  ["", "All languages"],
  ["en", "English"],
  ["fr", "French"],
  ["de", "German"],
  ["es", "Spanish"],
  ["it", "Italian"],
  ["pt", "Portuguese"],
  ["nl", "Dutch"],
  ["la", "Latin"],
  ["zh", "Chinese"],
];

export type SourcePage = {
  books: DiscoveryBook[];
  next: number | null;
  status: "loading" | "ready" | "error";
  error?: string;
  retryAt?: number;
};

export type Results = Partial<Record<CatalogSource, SourcePage>>;

export type Interest = { id?: string; title?: string; author?: string };

export function addUnique(target: DiscoveryBook[], book: DiscoveryBook) {
  const index = target.findIndex((other) => other.id === book.id || sameWork(other, book));
  if (index < 0) target.push(book);
  else if (target[index].canRead === false && book.canRead !== false) target[index] = book;
}
