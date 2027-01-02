import { lazy, useEffect, useRef, type ReactNode } from "react";

import { type Item } from "../storage";

import { BookCoverImage } from "./CoverArt";
import { freeBooks } from "./free-books";

import { BASE } from "../../base";
import { title, bookKey, type Reading } from "./model";

export const Reader = lazy(() => import("./Reader"));

export const route = () => location.pathname.split("/books/read/")[1] || "";

export function ShelfGlyph({ name }: { name: "library" | "reading" | "finished" | "notebook" | "discover" | "collection" | "settings" | "search" }) {
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === "library" && <><rect x="3.5" y="4.5" width="4" height="15" rx="1" /><rect x="9.5" y="4.5" width="4" height="15" rx="1" /><path d="m15 6 3.8-.8 3 14.5-3.8.8z" /></>}
      {name === "reading" && <><path d="M12 6.5c-2.4-2-5.5-2.8-9-2v13c3.5-.8 6.6 0 9 2 2.4-2 5.5-2.8 9-2v-13c-3.5-.8-6.6 0-9 2z" /><path d="M12 6.5v13" /></>}
      {name === "finished" && <><circle cx="12" cy="12" r="8.5" /><path d="m8 12 2.7 2.7 5.5-5.5" /></>}
      {name === "notebook" && <><rect x="5" y="3.5" width="14" height="17" rx="2" /><path d="M8.5 8h7M8.5 12h7M8.5 16h4" /></>}
      {name === "discover" && <><circle cx="12" cy="12" r="8.5" /><path d="m15.8 8.2-2.1 5.5-5.5 2.1 2.1-5.5z" /></>}
      {name === "collection" && <path d="M3.5 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />}
      {name === "settings" && <><path d="m9.5 4 .7-1h3.6l.7 2 1.8 1.1 2.1-.4 1.8 3.1-1.4 1.6v2.2l1.4 1.6-1.8 3.1-2.1-.4-1.8 1.1-.7 2h-3.6l-.7-2-1.8-1.1-2.1.4-1.8-3.1 1.4-1.6v-2.2L3.8 8.8l1.8-3.1 2.1.4z" /><circle cx="12" cy="11.5" r="3" /></>}
      {name === "search" && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 4.5 4.5" /></>}
    </svg>
  );
}

export function safeBookFilename(title: string) {
  const encoder = new TextEncoder();
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim();
  let name = "";
  for (const char of clean) {
    if (encoder.encode(name + char).length > 180) break;
    name += char;
  }
  return (name.trim() || "Book") + ".epub";
}

export function Dialog({ name, close, children }: { name: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={"bk-dialog " + (name === "Book details" ? "bk-book-dialog" : name === "Free edition" ? "bk-edition-dialog" : "")}
      onCancel={close}
      aria-label={name}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section>
        <header>
          <h2>{name}</h2>
          <button aria-label="Close" onClick={close}>
            ×
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}

export function Cover({ item, b }: { item: Item; b: Reading }) {
  const name = title(item, b);
  const catalogBook = freeBooks.find((book) => book.id === b.catalogId);
  const cover = b.cover || (catalogBook?.cover ? BASE + catalogBook.cover : "");
  return (
    <div className="bk-cover" data-book-cover={bookKey(item)}>
      <BookCoverImage title={name} author={b.author} category={catalogBook?.category} src={cover} />
    </div>
  );
}
