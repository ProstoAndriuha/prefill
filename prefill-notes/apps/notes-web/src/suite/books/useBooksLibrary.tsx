import { bookCoverMotion } from "../../reading-motion";

import { useEffect } from "react";

import { type Item } from "../storage";

import { title, tags, format, bookKey, initial, type BuiltinView } from "./model";
import { filterLibraryBooks, pickContinueReading } from "./library-filter";

import { route } from "./books-tools";
import type { BooksProps } from "./useBooksState";
import type { useBooksState } from "./useBooksState";

export function useBooksLibrary(previous: BooksProps & ReturnType<typeof useBooksState>) {
  const {
    lib,
    file,
    setFile,
    view,
    query,
    bookFormat,
    sort,
    fail,
    started,
    close,
    run,
  } = previous;
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      run(() => lib.load());
    }
    const pop = () => setFile(route()),
      flush = () => void lib.flush().catch(() => {});
    const leave = (e: BeforeUnloadEvent) => {
      if (lib.dirty.size) {
        e.preventDefault();
        flush();
      }
    };
    window.addEventListener("popstate", pop);
    const reconnect = () =>
      void lib
        .flush()
        .then(() => lib.refresh(route()))
        .catch(() => {});
    window.addEventListener("online", reconnect);
    window.addEventListener("beforeunload", leave);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("popstate", pop);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("beforeunload", leave);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [lib]);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void lib.refresh(file).catch(() => {});
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [lib, file]);
  const files = lib.items.filter((i) => format(i)),
    folders = lib.items.filter((i) => i.source === "drive" && i.data.type === "folder");
  const current = files.find((i) => bookKey(i) === file);
  const data = (i: Item) => lib.books.get(bookKey(i)) ?? initial(bookKey(i));
  useEffect(() => {
    if (current) lib.update(file, { hidden: false, opened: Date.now() });
  }, [file, current, lib]);
  function open(i?: Item, mark = "") {
    const cover = i ? document.querySelector<HTMLElement>('[data-book-cover="' + CSS.escape(bookKey(i)) + '"]') : null;
    if (i || file) bookCoverMotion(i ? title(i, data(i)) : current ? title(current, data(current)) : "Book", !i, cover);
    lib.remote = undefined;
    const k = i ? bookKey(i) : "";
    history.pushState(null, "", k ? "/books/read/" + k + (mark ? "#" + mark : "") : "/books/");
    setFile(k);
    close();
    fail("");
  }
  const isBuiltin = (name: BuiltinView) => view.kind === "builtin" && view.name === name;
  const members = files.filter((i) => lib.books.has(bookKey(i)) && !data(i).hidden);
  const shelves = [...new Set(members.flatMap((i) => tags(data(i).collections)))];
  const shown = filterLibraryBooks(members, data, { query, view, bookFormat, sort });
  const recent = pickContinueReading(shown, data, { view, query, sort });
  const remainingBooks = shown.filter((i) => i !== recent);

  return {
    files,
    folders,
    current,
    data,
    open,
    isBuiltin,
    members,
    shelves,
    shown,
    recent,
    remainingBooks,
  };
}
