import { useRef, useState, useReducer } from "react";

import type { ShellProps } from "../../App";

import { useTheme } from "../../theme";
import { type Item } from "../storage";
import { Library } from "./library";

import { type DiscoveryBook } from "./catalog";

import { type BooksView } from "./model";
import { type BookFormatFilter } from "./library-filter";

import { route } from "./books-tools";
export type BooksProps = ShellProps;

export function useBooksState(previous: BooksProps) {
  const {
    me,
    onUsage,
  } = previous;
  const [sidebar, resize] = useState(228),
    start = useRef(228);
  const adjust = (n: number) => resize(Math.max(174, Math.min(388, n)));
  const [, refresh] = useReducer((n) => n + 1, 0);
  const [lib] = useState(() => new Library(me, refresh, onUsage));
  const [file, setFile] = useState(route),
    [panel, setPanel] = useState(""),
    [view, setView] = useState<BooksView>({ kind: "builtin", name: "Library" }),
    [query, search] = useState(""),
    [bookFormat, setBookFormat] = useState<BookFormatFilter>(""),
    [sort, order] = useState("Recent"),
    [list, toggle] = useState(() => localStorage.getItem("books-layout") === "list");
  const uploadController = useRef<AbortController | null>(null);
  const prepareController = useRef<AbortController | null>(null);
  const [duplicate, decide] = useState<{ name: string; resolve: (decision: "existing" | "both" | "cancel") => void }>();
  const [retry, setRetry] = useState<File[]>([]);
  const [retryOptions, setRetryOptions] = useState<{ edition: DiscoveryBook; read: boolean; cover?: string }>();
  const [edition, setEdition] = useState<DiscoveryBook>();
  const [editionError, setEditionError] = useState("");
  const [error, fail] = useState(""),
    [busy, status] = useState(""),
    [folder, destination] = useState("auto"),
    [selected, pick] = useState<Item>(),
    [filter, find] = useState("");
  const input = useRef<HTMLInputElement>(null),
    started = useRef(false),
    stop = useRef(false),
    theme = useTheme();
  const close = () => {
    setPanel("");
    find("");
  };
  function run(action: () => Promise<unknown>) {
    fail("");
    void action()
      .catch((e) => fail(e.message || "Try again"))
      .finally(() => status(""));
  }

  return {
    sidebar,
    resize,
    start,
    adjust,
    lib,
    file,
    setFile,
    panel,
    setPanel,
    view,
    setView,
    query,
    search,
    bookFormat,
    setBookFormat,
    sort,
    order,
    list,
    toggle,
    uploadController,
    prepareController,
    duplicate,
    decide,
    retry,
    setRetry,
    retryOptions,
    setRetryOptions,
    edition,
    setEdition,
    editionError,
    setEditionError,
    error,
    fail,
    busy,
    status,
    folder,
    destination,
    selected,
    pick,
    filter,
    find,
    input,
    started,
    stop,
    theme,
    close,
    run,
  };
}
