import { useState, useRef, useEffect, useMemo, type ReactNode } from "react";

import type { Item } from "../storage";
import type { Library } from "./library";
import { type Source } from "./Page";
import { bookKey, format, colors, type Mark, type Reading, type Segment } from "./model";
import { type BookHit } from "./find";

import { defaults } from "./reader-tools";
export type ReaderProps = {
  item: Item;
  lib: Library;
  book: Reading;
  back: () => void;
  sync: ReactNode;
};

export function useReaderState(context: ReaderProps) {
  const {
    item,
    lib,
    book,
  } = context;
  const file = bookKey(item),
    pdf = format(item) === "PDF";
  const popup = useRef<HTMLDialogElement>(null);
  const [pin, pinContents] = useState(false);
  const [leaf, leafAt] = useState([1, 1]);
  const [source, setSource] = useState<Source>(),
    [error, fail] = useState(""),
    [panel, show] = useState(""),
    [page, setPage] = useState(book.page),
    [previous, remember] = useState<[number, number]>(),
    [focus, hide] = useState(false);
  const key = "books-view-" + file;
  const [prefs, set] = useState(
    () =>
      ({
        ...defaults,
        layout: pdf ? "Continuous" : "Automatic",
        ...JSON.parse(localStorage.getItem(key) || "{}"),
      }) as typeof defaults & { layout: string },
  );
  const [accumulated, accumulate] = useState<Segment[]>([]);
  const [relink, attach] = useState("");
  const [group, setGroup] = useState<string[]>([]),
    [penOnly, stylus] = useState(false);
  const [tool, choose] = useState(""),
    [color, paint] = useState<string>(colors.Yellow),
    [weight, setWeight] = useState(3),
    [selected, select] = useState<Segment[]>([]),
    [editing, edit] = useState(""),
    [query, find] = useState(""),
    [hits, results] = useState<BookHit[]>([]),
    [skippedPages, setSkippedPages] = useState(0),
    [attempt, retry] = useState(0),
    [searching, busy] = useState(false);
  const [match, highlight] = useState<Mark>();
  const [preview, scrub] = useState<number>();
  const [turnHint, hint] = useState<"left" | "right" | "">("");
  const restoreRef = useRef<(n: number, f: number) => void>(() => {});
  const turnRef = useRef<(direction: number) => void>(() => {});
  const saveTimer = useRef(0);
  const hintTimer = useRef(0);
  const turnAnimation = useRef<Animation | null>(null);
  const turnFrame = useRef(0);
  useEffect(
    () => () => {
      clearTimeout(hintTimer.current);
      cancelAnimationFrame(turnFrame.current);
      turnAnimation.current?.cancel();
    },
    [],
  );
  const [undo, stack] = useState<Mark[][]>([]),
    [redo, restack] = useState<Mark[][]>([]);
  const character = useRef(book.character);
  const currentPage = useRef(book.page);
  const restored = useRef<{ left: number; top: number } | null>(null);
  const viewport = useRef<{ width: number; height: number } | null>(null);
  const navigation = useRef(0);
  const captureNavigation = useRef(false);
  const queuedTurns = useRef<number[]>([]);
  const restoreFrame = useRef(0);
  const scroll = useRef<HTMLDivElement>(null),
    pos = useRef(book.offset),
    touch = useRef({ x: 0, y: 0 }),
    swiped = useRef(0),
    pending = useRef(""),
    bookRef = useRef(book);
  bookRef.current = book;
  const marks = useMemo(() => book.marks.filter((m) => !m.deleted), [book.marks]);
  const bookmark = marks.find((m) => m.kind === "Bookmark" && m.page === page);
  const placed = useMemo(() => marks.filter((m) => !m.review).concat(match ? [match] : []), [marks, match]);
  const active = marks.find((m) => m.id === editing);
  const total = source?.labels.length || 0;
  useEffect(() => {
    const screen = visualViewport;
    if (!screen) return;
    const measure = () => {
      if (screen.scale === 1) document.documentElement.style.setProperty("--bk-viewport", screen.height + "px");
    };
    screen.addEventListener("resize", measure);
    measure();
    return () => {
      screen.removeEventListener("resize", measure);
      document.documentElement.style.removeProperty("--bk-viewport");
    };
  }, []);
  const [wide, widen] = useState(innerWidth >= 960);
  const fixed = pdf || !!source?.epub?.fixed;
  // A spread needs enough width for two comfortable lines of text.
  const requested = prefs.layout === "Automatic" ? (wide ? "Spread" : "Paged") : prefs.layout;
  const layout = requested === "Spread" && !wide ? "Paged" : requested;
  const continuous = layout === "Continuous" && fixed;
  const paginated = !fixed && layout !== "Continuous" && !prefs.vertical;
  const rtl = source?.epub?.rtl;
  const columnStep = (el: HTMLElement) => el.clientWidth;
  const spread = layout === "Spread" && fixed;
  function update(patch: Partial<Reading>) {
    lib.update(file, patch);
  }
  function preference(patch: Partial<typeof prefs>) {
    const next = { ...prefs, ...patch };
    set(next);
    localStorage.setItem(key, JSON.stringify(next));
  }
  useEffect(() => {
    let frame = 0;
    let lastWidth = 0,
      lastHeight = 0;
    const resize = () => {
      const el = scroll.current;
      if (!el || (lastWidth === el.clientWidth && lastHeight === el.clientHeight)) return;
      lastWidth = el.clientWidth;
      lastHeight = el.clientHeight;
      // Keep the page count stable while the browser settles after rotation.
      const enough = lastWidth >= (fixed ? 900 : Math.max(760, prefs.size * 46)) && lastHeight >= 350;
      widen(enough);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => restoreRef.current(currentPage.current, pos.current));
    };
    const ro = new ResizeObserver(resize);
    if (scroll.current) ro.observe(scroll.current);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [source, layout, prefs.vertical, prefs.size, fixed]);

  return {
    restoreRef,
    turnRef,
    saveTimer,
    file,
    pdf,
    popup,
    pin,
    pinContents,
    leaf,
    leafAt,
    source,
    setSource,
    error,
    fail,
    panel,
    show,
    page,
    setPage,
    previous,
    remember,
    focus,
    hide,
    prefs,
    accumulated,
    accumulate,
    relink,
    attach,
    group,
    setGroup,
    penOnly,
    stylus,
    tool,
    choose,
    color,
    paint,
    weight,
    setWeight,
    selected,
    select,
    editing,
    edit,
    query,
    find,
    hits,
    results,
    skippedPages,
    setSkippedPages,
    attempt,
    retry,
    searching,
    busy,
    match,
    highlight,
    preview,
    scrub,
    turnHint,
    hint,
    hintTimer,
    turnAnimation,
    turnFrame,
    undo,
    stack,
    redo,
    restack,
    character,
    currentPage,
    restored,
    viewport,
    navigation,
    captureNavigation,
    queuedTurns,
    restoreFrame,
    scroll,
    pos,
    touch,
    swiped,
    pending,
    bookRef,
    marks,
    bookmark,
    placed,
    active,
    total,
    wide,
    fixed,
    layout,
    continuous,
    paginated,
    rtl,
    columnStep,
    spread,
    update,
    preference,
  };
}
