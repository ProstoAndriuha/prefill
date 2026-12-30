import { PdfCopy } from "./PdfCopy";
import "./reader-polish.css";
import { reattach } from "./anchors";
import { transformGroup } from "./geometry";
import { firstVisible, atOffset } from "./position";
import { Contents } from "./Contents";
import { Sketch } from "./Sketch";
import { Icon } from "../../icons";
import { useState, useRef, useEffect, useLayoutEffect, useMemo, type ReactNode, type CSSProperties } from "react";
import { pdfjs } from "../../notes/pdfjs";
import type { Item } from "../storage";
import type { Library } from "./library";
import { Page, selection, drawTools, type Source } from "./Page";
import { bookKey, title, format, colors, type Mark, type Reading, type Segment } from "./model";
import { findPages, type BookHit } from "./find";
import { parseEpub } from "./epub";
import { Notebook } from "./Notebook";
import { handleReaderKeydown } from "./shortcuts";
const styles = ["Highlight", "Underline", "Strike", "Wavy"];
const defaults = {
  theme: "System",
  font: "Georgia",
  publisher: false,
  hyphens: true,
  boldness: 400,
  tracking: 0,
  size: 20,
  spacing: 1.6,
  margin: 8,
  zoom: 1,
  fit: false,
  crop: false,
  offsetCover: false,
  leftHand: false,
  rotation: 0,
  align: "start",
  dim: false,
  vertical: false,
  transition: "Slide",
};
const readingPresets = [
  { name: "Paper", theme: "System", font: "Georgia", size: 20, spacing: 1.6, margin: 8 },
  { name: "Quiet", theme: "Light", font: "Prefill Sans", size: 18, spacing: 1.7, margin: 8 },
  { name: "Night", theme: "Dark", font: "Georgia", size: 19, spacing: 1.65, margin: 6 },
  { name: "Large Print", theme: "Light", font: "Georgia", size: 26, spacing: 1.75, margin: 5 },
] as const;
function ReaderGlyph({ name }: { name: "back" | "contents" | "search" | "bookmark" }) {
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === "back" && <path d="m15 5-7 7 7 7" />}
      {name === "contents" && <><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h1M4 12h1M4 18h1" /></>}
      {name === "search" && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 4.5 4.5" /></>}
      {name === "bookmark" && <path d="M6.5 20V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v15L12 16z" />}
    </svg>
  );
}
export default function Reader({
  item,
  lib,
  book,
  back,
  sync,
}: {
  item: Item;
  lib: Library;
  book: Reading;
  back: () => void;
  sync: ReactNode;
}) {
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
  const hintTimer = useRef(0);
  const [copyFeedback, setCopyFeedback] = useState<{
    target: "selection" | "citation" | "link";
    status: "copied" | "error";
    message: string;
  } | null>(null);
  const copyTimer = useRef(0);
  const turnAnimation = useRef<Animation | null>(null);
  const turnFrame = useRef(0);
  useEffect(
    () => () => {
      clearTimeout(hintTimer.current);
      clearTimeout(copyTimer.current);
      cancelAnimationFrame(turnFrame.current);
      turnAnimation.current?.cancel();
    },
    [],
  );
  async function copyToClipboard(text: string, target: "selection" | "citation" | "link") {
    clearTimeout(copyTimer.current);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopyFeedback({ target, status: "copied", message: "Copied" });
    } catch {
      setCopyFeedback({ target, status: "error", message: "Could not copy to clipboard" });
    }
    copyTimer.current = window.setTimeout(() => setCopyFeedback(null), 2000);
  }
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
      frame = requestAnimationFrame(() => restore(currentPage.current, pos.current));
    };
    const ro = new ResizeObserver(resize);
    if (scroll.current) ro.observe(scroll.current);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [source, layout, prefs.vertical, prefs.size, fixed]);
  useEffect(() => {
    let dead = false,
      dispose = () => {};
    void (async () => {
      const raw = await lib.read(item);
      if (dead) return;
      const revision = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", raw.slice())), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      const patch: Partial<Reading> = { revision };

      let src: Source;
      if (pdf) {
        const task = pdfjs.getDocument({ data: raw.slice() });
        dispose = () => void task.destroy();
        const doc = await task.promise;
        const labels = await doc.getPageLabels();
        src = { pdf: doc, labels: Array.from({ length: doc.numPages }, (_, i) => "Page " + (labels?.[i] || i + 1)) };
        const meta = await doc.getMetadata().catch(() => null);
        const info = meta?.info as { Title?: string; Author?: string } | undefined;
        if (!book.author && info?.Author) patch.author = info.Author;
        if (!book.title && info?.Title) patch.title = info.Title;
      } else {
        const epub = parseEpub(raw);
        dispose = epub.destroy;
        src = { epub, labels: epub.labels };
        if (!book.author) patch.author = epub.author;
        if (!book.title) patch.title = epub.title;
        if (epub.cover && !book.cover) {
          const img = new Image();
          img.src = epub.cover;
          img.onload = () => {
            if (dead) return;
            const cv = document.createElement("canvas");
            cv.width = 180;
            cv.height = 250;
            cv.getContext("2d")!.drawImage(img, 0, 0, 180, 250);
            update({ cover: cv.toDataURL("image/jpeg", 0.75) });
          };
        }
      }
      if (dead) return;
      if (book.revision && revision !== book.revision) {
        const texts: string[] = [];
        for (let n = 0; n < src.labels.length && !dead; n++) {
          const text = src.epub
            ? src.epub.section(n).textContent || ""
            : (await (await src.pdf!.getPage(n + 1)).getTextContent()).items.map((x) => ("str" in x ? x.str : "")).join("");
          texts.push(text);
        }
        if (dead) return;
        patch.marks = reattach(book.marks, texts);
        patch.cover = undefined;
      }
      const mark = book.marks.find((m) => m.id === location.hash.slice(1));
      if (mark) {
        character.current = undefined;
        pending.current = mark.id;
        pos.current = 0;
      }
      const start =
        src.epub && book.catalogId && !book.total && !book.revision && !book.page && !book.offset && !location.hash
          ? src.epub.start
          : undefined;
      if (start != null) {
        patch.page = start;
        patch.offset = 0;
        patch.character = undefined;
        character.current = undefined;
        pos.current = 0;
      }
      currentPage.current = Math.min(mark?.page ?? start ?? page, src.labels.length - 1);
      setPage(currentPage.current);
      setSource(src);
      update({ ...patch, total: src.labels.length });
    })().catch((e) => {
      if (!dead) fail("Could not open this book. " + (e as Error).message + " Try an unlocked, DRM-free copy.");
    });
    return () => {
      dead = true;
      dispose();
    };
  }, [item]);
  useEffect(() => {
    function changed() {
      if (tool) return;
      const sel = getSelection();
      if (!sel?.anchorNode || !scroll.current?.contains(sel.anchorNode) || sel.isCollapsed) return;
      const parts = selection();
      if (parts.length) {
        select(parts);
        hide(false);
      }
    }
    document.addEventListener("selectionchange", changed);
    return () => document.removeEventListener("selectionchange", changed);
  }, [tool]);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const idle = () => {
      if (
        !panel &&
        !tool &&
        !selected.length &&
        !document.activeElement?.closest(".bk-reader button,.bk-reader input,.bk-reader textarea")
      )
        hide(true);
    };
    let timer = 0;
    const schedule = () => {
      clearTimeout(timer);
      timer = window.setTimeout(idle, 2300);
    };
    el.addEventListener("wheel", schedule);
    el.addEventListener("touchmove", schedule);
    return () => {
      clearTimeout(timer);
      el.removeEventListener("wheel", schedule);
      el.removeEventListener("touchmove", schedule);
    };
  }, [source, panel, tool, selected]);
  function clear() {
    select([]);
    getSelection()?.removeAllRanges();
  }
  function close() {
    highlight(undefined);
    attach("");
    show("");
    edit("");
    clear();
    choose("");
    hide(false);
    requestAnimationFrame(() => scroll.current?.focus({ preventScroll: true }));
  }
  function pane(name: string) {
    highlight(undefined);
    hide(false);
    edit("");
    show(panel === name ? "" : name);
    choose("");
    clear();
  }
  function store(next: Mark[]) {
    const removed = bookRef.current.marks
      .filter((m) => !next.some((x) => x.id === m.id))
      .map((m) => (m.deleted ? m : { ...m, deleted: true, updated: Date.now() }));
    update({ marks: [...next, ...removed] });
  }
  const grouped = marks.filter((m) => group.includes(m.id) && m.points);
  function batch(changes: Mark[]) {
    stack((s) => [...s.slice(-39), marks]);
    restack([]);
    const changed = new Map(changes.map((m) => [m.id, { ...m, updated: Date.now() }]));
    store(marks.map((m) => changed.get(m.id) || m));
  }
  function save(m: Mark, history = true) {
    const old = bookRef.current.marks.filter((x) => !x.deleted);
    if (history) {
      stack((s) => [...s.slice(-39), old]);
      restack([]);
    }
    store([...old.filter((x) => x.id !== m.id), { ...m, updated: Date.now() }]);
  }
  function changeHistory(forward: boolean) {
    const src = forward ? redo : undo;
    if (!src.length) return;
    (forward ? stack : restack)((s) => [...s, marks]);
    (forward ? restack : stack)(src.slice(0, -1));
    store(src.at(-1)!.map((m) => ({ ...m, updated: Date.now() })));
    clear();
    edit("");
  }
  function editor(m: Mark) {
    if (m.id === "find") {
      highlight(undefined);
      return;
    }
    paint(m.sketch ? colors.Ink : m.color);
    clear();
    hide(false);
    edit(m.id);
    show("Note");
    choose("");
  }
  function add(kind: string, note = false) {
    const segments = [...accumulated, ...selected].sort((a, b) => a.page - b.page || a.start - b.start);
    accumulate([]);
    if (relink) {
      const original = marks.find((m) => m.id === relink);
      if (original && selected.length) {
        save({
          ...original,
          segments,
          page: segments[0].page,
          quote: segments.map((p) => p.quote).join(" "),
          review: false,
        });
        attach("");
        clear();
        return;
      }
    }
    const m: Mark = {
      id: crypto.randomUUID(),
      page: segments[0]?.page ?? page,
      kind,
      color,
      updated: Date.now(),
      quote: segments.map((s) => s.quote).join(" "),
      segments,
    };
    save(m);
    clear();
    if (note) editor(m);
  }
  function persist(n: number, f: number, c?: number) {
    currentPage.current = n;
    character.current = c;
    pos.current = f;
    if (bookRef.current.page !== n || Math.abs(bookRef.current.offset - f) > 0.001 || bookRef.current.character !== c)
      update({ page: n, offset: f, character: c, opened: Date.now() });
  }
  function restore(n: number, f: number) {
    const el = scroll.current;
    const target = el?.querySelector<HTMLElement>('[data-page="' + n + '"]');
    if (!el || !target) return;
    const text = target.querySelector(".bk-text");
    const anchor = !fixed && text && character.current != null ? atOffset(text, character.current) : null;
    const box = el.getBoundingClientRect();
    if (paginated) {
      const step = columnStep(el);
      // CSS columns omit the trailing gutter and the blank half of an odd spread.
      const count = Math.max(1, Math.ceil(((text?.scrollWidth || step) - 1) / step));
      target.style.setProperty("--bk-end", count * step - 1 + "px");
      const position = anchor?.height
        ? Math.floor((Math.abs(el.scrollLeft) + (rtl ? box.right - anchor.right : anchor.left - box.left)) / step)
        : Math.round(f * count);
      const index = Math.max(0, Math.min(count - 1, position));
      el.scrollLeft = (rtl ? -1 : 1) * step * index;
      leafAt([index + 1, count]);
    } else {
      el.scrollTop = anchor?.height
        ? el.scrollTop + anchor.top - box.top - 12
        : target.offsetTop + target.offsetHeight * f - (pdf ? 12 : 0);
    }
    restored.current = { left: el.scrollLeft, top: el.scrollTop };
    viewport.current = { width: el.clientWidth, height: el.clientHeight };
    // Capture only a deliberate navigation. A reflow can move this passage
    // into an earlier spread, but its original character must remain the anchor.
    if (captureNavigation.current) {
      captureNavigation.current = false;
      const c = !fixed ? firstVisible(el, !!rtl, n) : undefined;
      persist(n, f, c);
      if (queuedTurns.current.length) {
        const turns = queuedTurns.current.splice(0);
        const token = navigation.current;
        requestAnimationFrame(() => {
          if (token === navigation.current) turns.forEach((direction) => turn(direction));
        });
      }
    }
  }
  function go(n: number, f = 0, jump = false, id = "") {
    if (n < 0 || n >= total) return;
    clearTimeout(saveTimer.current);
    cancelAnimationFrame(restoreFrame.current);
    queuedTurns.current = [];
    const token = ++navigation.current;
    captureNavigation.current = !fixed;
    if (jump) remember([currentPage.current, pos.current]);
    pending.current = id;
    setPage(n);
    persist(n, f);
    clear();
    hide(false);
    if (jump) show("");
    restoreFrame.current = requestAnimationFrame(() => {
      if (token === navigation.current) restore(currentPage.current, pos.current);
    });
  }
  useLayoutEffect(() => {
    restore(page, pos.current);
  }, [source, prefs, wide, panel, continuous ? 0 : page]);
  useEffect(() => {
    if (!source || !pending.current) return;
    let tries = 0;
    const t = setInterval(() => {
      const id = pending.current;
      const target = Array.from(scroll.current?.querySelectorAll<HTMLElement>("[data-id]") || []).find(
        (e) => e.dataset.id === id,
      );
      if (target) {
        if (paginated) {
          const el = scroll.current!,
            b = target.getBoundingClientRect(),
            box = el.getBoundingClientRect();
          const index = Math.floor((Math.abs(el.scrollLeft) + (rtl ? box.right - b.right : b.left - box.left)) / el.clientWidth);
          el.scrollLeft = (rtl ? -1 : 1) * el.clientWidth * index;
        } else target.scrollIntoView({ block: "center" });
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
          target.animate([{ opacity: 0.15 }, { opacity: 1 }], { duration: 500 });
      }
      if (target || tries++ > 20) {
        pending.current = "";
        clearInterval(t);
      }
    }, 100);
    return () => clearInterval(t);
  }, [page, source, panel, book.page, editing, match]);
  const saveTimer = useRef(0);
  function scrolled() {
    const el = scroll.current;
    if (!el) return;
    const last = restored.current;
    // Browsers emit scroll events for assignments and for layout changes.
    // Ignore those events while the requested coordinates still match.
    if (viewport.current && (viewport.current.width !== el.clientWidth || viewport.current.height !== el.clientHeight)) return;
    if (last && Math.abs(last.left - el.scrollLeft) < 1 && Math.abs(last.top - el.scrollTop) < 1) return;
    restored.current = null;
    clearTimeout(saveTimer.current);
    let n = currentPage.current,
      f = 0,
      c: number | undefined;
    if (paginated) {
      const step = columnStep(el);
      const count = Math.max(1, Math.round(el.scrollWidth / step));
      const index = Math.round(Math.abs(el.scrollLeft) / step);
      leafAt([index + 1, count]);
      f = index / count;
      c = firstVisible(el, !!rtl, n);
    } else {
      const first = Array.from(el.querySelectorAll<HTMLElement>("[data-page]")).find(
        (x) => x.offsetTop + x.offsetHeight > el.scrollTop + 16,
      );
      if (!first) return;
      n = Number(first.dataset.page);
      f = Math.max(0, (el.scrollTop - first.offsetTop) / first.offsetHeight);
      c = pdf ? undefined : firstVisible(el, !!rtl, n);
      setPage(n);
    }
    // Retain the latest visible passage immediately, even if rotation occurs
    // before the deferred save. Only the storage update is debounced.
    currentPage.current = n;
    pos.current = f;
    character.current = c;
    const token = navigation.current;
    saveTimer.current = window.setTimeout(() => {
      if (token === navigation.current) persist(n, f, c);
    }, 120);
  }
  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
      cancelAnimationFrame(restoreFrame.current);
    },
    [],
  );
  function animateTurn(dir: number) {
    if (
      !source?.epub ||
      layout === "Continuous" ||
      prefs.vertical ||
      prefs.transition === "Instant" ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    turnAnimation.current?.cancel();
    cancelAnimationFrame(turnFrame.current);
    const fromRight = dir > 0 !== !!rtl;
    hint(fromRight ? "right" : "left");
    clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => hint(""), 220);
    // Wait for the new chapter or column to be in place before animating it.
    turnFrame.current = requestAnimationFrame(() => {
      turnFrame.current = requestAnimationFrame(() => {
        const el = scroll.current;
        if (!el?.animate) return;
        const frames =
          prefs.transition === "Fade"
            ? [{ opacity: 0.45 }, { opacity: 1 }]
            : [
                { opacity: 0.72, transform: "translateX(" + (fromRight ? 16 : -16) + "px)" },
                { opacity: 1, transform: "translateX(0)" },
              ];
        turnAnimation.current = el.animate(frames, { duration: 160, easing: "steps(4, end)" });
      });
    });
  }
  function turn(dir: number) {
    const el = scroll.current;
    if (!el) return;
    if (captureNavigation.current) {
      queuedTurns.current.push(dir);
      return;
    }
    if (paginated) {
      const step = columnStep(el),
        next = Math.round(Math.abs(el.scrollLeft) / step) + dir;
      if (next >= 0 && next * step < el.scrollWidth - 2) {
        clearTimeout(saveTimer.current);
        ++navigation.current;
        el.scrollLeft = (rtl ? -1 : 1) * next * step;
        restored.current = { left: el.scrollLeft, top: el.scrollTop };
        viewport.current = { width: el.clientWidth, height: el.clientHeight };
        captureNavigation.current = false;
        cancelAnimationFrame(restoreFrame.current);
        const count = Math.max(1, Math.round(el.scrollWidth / step));
        leafAt([next + 1, count]);
        persist(currentPage.current, next / count, firstVisible(el, !!rtl, currentPage.current));
        animateTurn(dir);
        return;
      }
      if (currentPage.current + dir >= 0 && currentPage.current + dir < total) {
        go(currentPage.current + dir, dir < 0 ? 1 : 0);
        animateTurn(dir);
      }
      return;
    }
    if ((dir === 1 && el.scrollHeight - el.scrollTop > el.clientHeight + 3) || (dir === -1 && el.scrollTop > 3)) {
      el.scrollBy(0, dir * Math.max(40, el.clientHeight - 42));
      return;
    }
    const next = page + dir * (spread && !(prefs.offsetCover && (page === 0 || (page === 1 && dir < 0))) ? 2 : 1);
    if (next >= 0 && next < total) {
      go(next, dir === -1 && !pdf ? 1 : 0);
      animateTurn(dir);
    }
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      handleReaderKeydown(e, {
        tool,
        hasGrouped: grouped.length > 0,
        hasSelection: selected.length > 0,
        rtl: Boolean(source?.epub?.rtl),
        total,
        close,
        nudgeGroup: (dx, dy) => batch(transformGroup(grouped, dx, dy)),
        showChrome: () => hide(false),
        openFind: () => pane("Find"),
        annotate: (withNote = false) => add("Highlight", withNote),
        changeHistory,
        go,
        turn,
      });
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  useEffect(() => {
    results([]);
    setSkippedPages(0);
    busy(Boolean(query.trim() && source));
    if (!query.trim() || !source) return;
    let cancel = false;
    const t = setTimeout(async () => {
      const { rows, skipped } = await findPages(
        query,
        total,
        async (i) => source.epub
          ? source.epub.section(i).textContent || ""
          : (await (await source.pdf!.getPage(i + 1)).getTextContent()).items.map((x) => ("str" in x ? x.str : "")).join(""),
        () => cancel,
        results,
      );
      if (!cancel) {
        results(rows);
        setSkippedPages(skipped);
        busy(false);
      }
    }, 250);
    return () => {
      cancel = true;
      clearTimeout(t);
    };
  }, [query, source, total, attempt]);
  function expand(el: Element, label: string) {
    const dialog = popup.current!;
    dialog.setAttribute("aria-label", label);
    const content = dialog.querySelector("article")!;
    const copy = el.cloneNode(true) as HTMLElement;
    copy.removeAttribute("style");
    copy.querySelectorAll("a").forEach((a) => a.removeAttribute("href"));
    content.replaceChildren(copy);
    dialog.showModal();
  }
  const pages =
    spread && prefs.offsetCover && page === 0
      ? [0]
      : continuous
        ? Array.from({ length: total }, (_, n) => n)
        : spread && page + 1 < total
          ? [page, page + 1]
          : [page];
  const swatches = (
    <div className="bk-line">
      {Object.entries(colors).map(([name, c]) => (
        <button
          className="bk-color"
          key={c}
          aria-label={name}
          title={name}
          aria-pressed={(active?.sketch ? color : active?.color || color) === c}
          style={{ background: c }}
          onClick={() => {
            paint(c);
            if (active && !active.sketch) save({ ...active, color: c });
          }}
        />
      ))}
    </div>
  );
  const historyButtons = (
    <>
      <button disabled={!undo.length} onClick={() => changeHistory(false)}>
        Undo
      </button>
      <button disabled={!redo.length} onClick={() => changeHistory(true)}>
        Redo
      </button>
    </>
  );
  const previewSection = preview ?? page;
  return (
    <section
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" && (e.clientY < 44 || e.clientY > innerHeight - 44)) hide(false);
      }}
      className={"bk-reader " + (focus ? "bk-focus" : "")}
      data-theme-book={prefs.theme}
    >
      <header className="bk-head">
        <button onClick={back} aria-label="Back to library">
          <ReaderGlyph name="back" /> <span>Library</span>
        </button>
        <strong title={title(item, book)}>{title(item, book)}</strong>
        {sync}
        <div className="bk-head-actions">
          <button onClick={() => pane("Contents")} aria-label="Contents" title="Contents" aria-pressed={panel === "Contents"}>
            <ReaderGlyph name="contents" />
          </button>
          <button onClick={() => pane("Find")} aria-label="Find in book" title="Find in book" aria-pressed={panel === "Find"}>
            <ReaderGlyph name="search" />
          </button>
          <button aria-label="Reading settings" title="Reading settings" aria-pressed={panel === "Layout"} onClick={() => pane("Layout")}>
            {pdf ? <Icon name="fit" /> : <span className="bk-aa">Aa</span>}
          </button>
          <button
            aria-label={bookmark ? "Edit bookmark" : "Bookmark"}
            title={bookmark ? "Edit bookmark" : "Bookmark"}
            data-bookmarked={!!bookmark}
            onClick={() => (bookmark ? editor(bookmark) : add("Bookmark", true))}
          >
            <ReaderGlyph name="bookmark" />
          </button>
          <button aria-pressed={panel === "Tools"} onClick={() => pane("Tools")}>Tools</button>
        </div>
      </header>
      {error ? (
        <p className="bk-center" role="alert">
          {error}
        </p>
      ) : !source ? (
        <p className="bk-center">Opening book…</p>
      ) : (
        <>
          {lib.remote?.file === file && (
            <div className="bk-line" role="status">
              Another device reached {source.labels[lib.remote.page]}.
              <button
                onClick={() => {
                  const remote = lib.remote!;
                  lib.remote = undefined;
                  go(remote.page, remote.offset, true);
                }}
              >
                Resume there
              </button>
              <button
                onClick={() => {
                  lib.remote = undefined;
                  update({ page, offset: pos.current });
                }}
              >
                Stay here
              </button>
            </div>
          )}
          <dialog
            ref={popup}
            className="bk-dialog bk-figure"
            onClick={(e) => {
              if (e.target === popup.current) popup.current.close();
            }}
          >
            <section>
              <header>
                <strong>{title(item, book)}</strong>
                <button onClick={() => popup.current?.close()}>Return to book</button>
              </header>
              <article />
            </section>
          </dialog>
          <div className="bk-body">
            {pin && (
              <aside className="bk-docked">
                <header>
                  <strong>Contents</strong>
                  <button onClick={() => pinContents(false)}>Unpin</button>
                </header>
                <Contents source={source} page={page} jump={(n) => go(n, 0, true)} />
              </aside>
            )}
            <div
              ref={scroll}
              tabIndex={0}
              aria-label="Reading area"
              dir={rtl ? "rtl" : "ltr"}
              className={
                "bk-scroll " +
                (tool ? "bk-drawing " : "") +
                (prefs.fit ? "bk-fit " : "") +
                (paginated ? "bk-paginated " : "") +
                (spread ? "bk-spread" : "") +
                (layout === "Spread" && !fixed ? " bk-columns" : "")
              }
              onScroll={scrolled}
              onLoadCapture={() => {
                if (paginated) restore(page, pos.current);
              }}
              style={
                {
                  "--bk-size": prefs.size + "px",
                  "--bk-font":
                    prefs.font === "Prefill Sans"
                      ? "var(--font-sans)"
                      : prefs.font === "Prefill Mono"
                        ? "var(--font-mono)"
                        : prefs.font,
                  "--bk-weight": prefs.boldness,
                  "--bk-tracking": prefs.tracking + "em",
                  "--bk-hyphens": prefs.hyphens ? "auto" : "none",
                  "--bk-height": prefs.spacing,
                  "--bk-pad": prefs.margin + "%",
                  "--bk-column-pad": prefs.margin + "cqw",
                  "--bk-align": prefs.align,
                  "--bk-light": prefs.dim ? ".72" : "1",
                  "--bk-direction": prefs.vertical ? "vertical-rl" : "horizontal-tb",
                } as CSSProperties
              }
              onTouchStart={(e) => {
                if (e.touches.length === 1) touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
              }}
              onTouchEnd={(e) => {
                const dx = e.changedTouches[0].clientX - touch.current.x;
                const dy = e.changedTouches[0].clientY - touch.current.y;
                if (
                  !tool &&
                  !panel &&
                  !selected.length &&
                  getSelection()?.isCollapsed &&
                  !prefs.vertical &&
                  layout !== "Continuous" &&
                  Math.abs(dx) > 60 &&
                  Math.abs(dx) > Math.abs(dy) * 1.6 &&
                  prefs.zoom <= 1
                ) {
                  swiped.current = Date.now();
                  turn((dx < 0 ? 1 : -1) * (source.epub?.rtl ? -1 : 1));
                }
              }}
              onClick={(e) => {
                if (Date.now() - swiped.current < 350) return;
                const target = e.target as HTMLElement;
                const figure = target.closest("img,table");
                if (figure && source.epub && !tool && getSelection()?.isCollapsed && !target.closest("a")) {
                  expand(figure, "Expanded figure");
                  return;
                }
                const link = target.closest("a");
                if (link) {
                  e.preventDefault();
                  const { external, page: n, target: anchor } = link.dataset;
                  if (external) {
                    if (confirm("Open " + external + "?")) window.open(external, "_blank", "noopener,noreferrer");
                  } else if (n) {
                    if (+n < 0) return;
                    if (source.epub && link.dataset.footnote) {
                      const ref = Array.from(source.epub.section(+n).querySelectorAll<HTMLElement>("[data-anchor]")).find(
                        (el) => el.dataset.anchor === anchor,
                      );
                      if (ref) {
                        expand(ref, "Footnote");
                        return;
                      }
                    }
                    go(+n, 0, true);
                    requestAnimationFrame(() =>
                      Array.from(scroll.current?.querySelectorAll<HTMLElement>("[data-anchor]") || [])
                        .find((x) => x.dataset.anchor === anchor)
                        ?.scrollIntoView(),
                    );
                  }
                  return;
                }
                if (tool || target.closest("button") || !getSelection()?.isCollapsed) return;
                if (selected.length) {
                  clear();
                  return;
                }
                if (panel) {
                  close();
                  return;
                }
                const r = e.currentTarget.getBoundingClientRect(),
                  x = (e.clientX - r.left) / r.width;
                if (!prefs.vertical && layout !== "Continuous" && (x < 0.18 || x > 0.82))
                  turn((x < 0.18 ? -1 : 1) * (source.epub?.rtl ? -1 : 1));
                else hide(!focus);
              }}
            >
              {pages.map((n) => (
                <Page
                  key={n}
                  source={source}
                  page={n}
                  marks={placed}
                  tool={tool}
                  group={group}
                  setGroup={setGroup}
                  batch={batch}
                  penOnly={penOnly}
                  color={color}
                  weight={weight}
                  navigate={(n) => go(n, 0, true)}
                  crop={prefs.crop}
                  publisher={prefs.publisher}
                  zoom={prefs.zoom}
                  rotation={prefs.rotation}
                  layout={layout}
                  refresh={JSON.stringify(prefs)}
                  edit={editor}
                  save={save}
                  cover={(s) => {
                    if (!bookRef.current.cover) update({ cover: s });
                  }}
                />
              ))}
            </div>
            {turnHint && <div key={turnHint} className={"bk-turn-hint bk-turn-" + turnHint} aria-hidden="true" />}
            {panel && (
              <aside className={"bk-panel " + (prefs.leftHand && panel === "Tools" ? "bk-left" : "")} aria-label={panel}>
                <header>
                  <h2>{panel === "Layout" && !fixed ? "Appearance" : panel}</h2>
                  <button onClick={close}>{active ? "Done" : "Close"}</button>
                </header>
                {panel === "Contents" && (
                  <>
                    <button
                      className="bk-dock-action"
                      onClick={() => {
                        pinContents(!pin);
                        close();
                      }}
                    >
                      {pin ? "Unpin contents" : "Pin contents on left"}
                    </button>
                    <Contents source={source} page={page} jump={(n) => go(n, 0, true)} />
                  </>
                )}
                {panel === "Find" && (
                  <>
                    <input
                      autoFocus
                      type="search"
                      aria-label="Find in book"
                      placeholder="Find in book"
                      value={query}
                      onChange={(e) => find(e.target.value)}
                    />
                    {searching
                      ? "Searching…"
                      : skippedPages > 0
                        ? (
                          <div role="status">
                            Search incomplete: {skippedPages} {skippedPages === 1 ? "page" : "pages"} could not be searched.{" "}
                            <button onClick={() => retry((n) => n + 1)}>Retry search</button>
                          </div>
                        )
                        : query.trim() && !hits.length
                          ? "No matches. Scanned pages may have no searchable text."
                          : null}
                    {hits.map((h) => (
                      <button
                        key={h.page}
                        onClick={() => {
                          highlight({
                            id: "find",
                            page: h.page,
                            segments: [h.segment],
                            kind: "Highlight",
                            color: colors.Blue,
                            updated: Date.now(),
                          });
                          go(h.page, 0, true, "find");
                        }}
                      >
                        <small>{source.labels[h.page]}</small>
                        <p>{h.text}</p>
                      </button>
                    ))}
                  </>
                )}
                {panel === "Notebook" && (
                  <Notebook
                    lib={lib}
                    items={[item]}
                    jump={(_, id) => go(marks.find((m) => m.id === id)!.page, 0, true, id)}
                    edit={editor}
                  />
                )}
                {panel === "Layout" && (
                  <>
                    <label>
                      Layout
                      <select aria-label="Layout" value={prefs.layout} onChange={(e) => preference({ layout: e.target.value })}>
                        {["Automatic", "Continuous", "Paged", "Spread"].map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Surface
                      <select aria-label="Surface" value={prefs.theme} onChange={(e) => preference({ theme: e.target.value })}>
                        {["System", "Light", "Sepia", "Dark"].map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    </label>
                    {!fixed && (
                      <>
                        <div className="bk-presets" role="group" aria-label="Reading presets">
                          {readingPresets.map(({ name, ...preset }) => {
                            const selected =
                              !prefs.publisher &&
                              !prefs.vertical &&
                              prefs.boldness === 400 &&
                              prefs.tracking === 0 &&
                              prefs.align === "start" &&
                              prefs.hyphens &&
                              Object.entries(preset).every(([k, v]) => prefs[k as keyof typeof prefs] === v);
                            return (
                              <button
                                key={name}
                                className="bk-preset"
                                data-preset={name}
                                aria-pressed={selected}
                                onClick={() =>
                                  preference({
                                    ...preset,
                                    publisher: false,
                                    vertical: false,
                                    boldness: 400,
                                    tracking: 0,
                                    align: "start",
                                    hyphens: true,
                                  })
                                }
                              >
                                <span className="bk-preset-sample" aria-hidden="true">
                                  The tide turned.
                                </span>
                                <span>{name}</span>
                              </button>
                            );
                          })}
                        </div>
                        <label>
                          Page transition
                          <select
                            aria-label="Page transition"
                            value={prefs.transition}
                            onChange={(e) => preference({ transition: e.target.value })}
                          >
                            {["Slide", "Fade", "Instant"].map((t) => (
                              <option key={t}>{t}</option>
                            ))}
                          </select>
                        </label>
                      </>
                    )}
                    {fixed ? (
                      <>
                        <label>
                          Zoom · {prefs.fit ? "Fit page" : Math.round(prefs.zoom * 100) + "%"}
                          <input
                            type="range"
                            min=".5"
                            max="3"
                            step=".1"
                            value={prefs.zoom}
                            onChange={(e) => preference({ zoom: +e.target.value, fit: false })}
                          />
                        </label>
                        <button onClick={() => preference({ zoom: 1, fit: false })}>Fit width</button>
                        <button onClick={() => preference({ fit: true, zoom: 1 })}>Fit page</button>
                        {pdf && <button onClick={() => preference({ rotation: (prefs.rotation + 90) % 360 })}>Rotate 90°</button>}
                        <label>
                          <span>
                            <input
                              type="checkbox"
                              checked={prefs.offsetCover}
                              onChange={(e) => preference({ offsetCover: e.target.checked })}
                            />{" "}
                            Show cover alone in spreads
                          </span>
                        </label>
                        {pdf && (
                          <label>
                            <span>
                              <input
                                type="checkbox"
                                checked={prefs.crop}
                                onChange={(e) => preference({ crop: e.target.checked })}
                              />{" "}
                              Crop outer margins
                            </span>
                          </label>
                        )}
                        <button onClick={() => preference({ dim: !prefs.dim })}>
                          {prefs.dim ? "Original colors" : "Dim pages"}
                        </button>
                      </>
                    ) : (
                      <>
                        <label>
                          <span>
                            <input
                              type="checkbox"
                              checked={prefs.publisher}
                              onChange={(e) => preference({ publisher: e.target.checked })}
                            />{" "}
                            Publisher formatting
                          </span>
                        </label>
                        <label>
                          Typeface
                          <select value={prefs.font} onChange={(e) => preference({ font: e.target.value })}>
                            {["Georgia", "Palatino", "Prefill Sans", "Prefill Mono", "Verdana", "monospace"].map((f) => (
                              <option key={f}>{f}</option>
                            ))}
                          </select>
                        </label>
                        {(["size", "spacing", "margin"] as const).map((k) => (
                          <label key={k}>
                            {k} · {prefs[k]}
                            <input
                              type="range"
                              min={k === "size" ? 14 : k === "margin" ? 1 : 1.2}
                              max={k === "size" ? 42 : k === "margin" ? 20 : 2.2}
                              step={k === "spacing" ? 0.05 : 1}
                              value={prefs[k]}
                              onChange={(e) => preference({ [k]: +e.target.value })}
                            />
                          </label>
                        ))}
                        <label>
                          Font weight · {prefs.boldness}
                          <input
                            type="range"
                            min="300"
                            max="800"
                            step="100"
                            value={prefs.boldness}
                            onChange={(e) => preference({ boldness: +e.target.value })}
                          />
                        </label>
                        <label>
                          Letter spacing · {prefs.tracking} em
                          <input
                            type="range"
                            min="0"
                            max=".15"
                            step=".01"
                            value={prefs.tracking}
                            onChange={(e) => preference({ tracking: +e.target.value })}
                          />
                        </label>
                        <label>
                          <span>
                            <input
                              type="checkbox"
                              checked={prefs.hyphens}
                              onChange={(e) => preference({ hyphens: e.target.checked })}
                            />{" "}
                            Hyphenation
                          </span>
                        </label>
                        <button onClick={() => preference({ align: prefs.align === "start" ? "justify" : "start" })}>
                          Toggle justification
                        </button>
                        <button onClick={() => preference({ vertical: !prefs.vertical })}>Toggle vertical text</button>
                      </>
                    )}
                    <button onClick={() => preference({ ...defaults, layout: pdf ? "Continuous" : "Automatic" })}>Reset</button>
                  </>
                )}
                {panel === "Tools" && (
                  <>
                    <button onClick={() => add("Note", true)}>Add note</button>
                    <button onClick={() => add("Book note", true)}>Book note</button>
                    <div className="bk-line">{historyButtons}</div>
                    <p>Select text to highlight, underline or comment.</p>
                    {(pdf || source.epub?.fixed) && (
                      <>
                        {swatches}
                        <label>
                          <span>
                            <input
                              type="checkbox"
                              checked={prefs.leftHand}
                              onChange={(e) => preference({ leftHand: e.target.checked })}
                            />{" "}
                            Left-handed tools
                          </span>
                          <span>
                            <input type="checkbox" checked={penOnly} onChange={(e) => stylus(e.target.checked)} /> Stylus only ·
                            pan with fingers
                          </span>
                          Stroke width
                          <input type="range" min="1" max="12" value={weight} onChange={(e) => setWeight(+e.target.value)} />
                        </label>
                        <div className="bk-line">
                          {drawTools.map((t) => (
                            <button
                              key={t}
                              onClick={() => {
                                setGroup([]);
                                choose(t);
                                show("");
                              }}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    {pdf && <button onClick={() => pane("PDF copy")}>Export annotated PDF</button>}
                    <small>
                      Use arrows to turn pages, Ctrl/⌘ F to find, H to highlight, N for a note, Ctrl/⌘ Z to undo and Escape to
                      close tools.
                    </small>
                  </>
                )}
                {panel === "PDF copy" && <PdfCopy lib={lib} item={item} marks={placed} />}
                {active && (
                  <>
                    {active.quote && (
                      <details open className="bk-quote">
                        <summary>Selected passage</summary>
                        <blockquote>{active.quote}</blockquote>
                      </details>
                    )}
                    {active.quote && (
                      <button
                        onClick={() =>
                          void copyToClipboard(
                            active.quote + " — " + title(item, book) + ", " + source.labels[active.page],
                            "citation",
                          )
                        }
                      >
                        {copyFeedback?.target === "citation" && copyFeedback.status === "copied"
                          ? "Copied"
                          : "Copy with citation"}
                      </button>
                    )}
                    {active.segments?.length && active.kind !== "Note" ? (
                      <button onClick={() => save({ ...active, kind: "Note" })}>Remove style, keep note</button>
                    ) : null}
                    <textarea
                      rows={5}
                      autoFocus
                      aria-label="Note"
                      placeholder="Write a note…"
                      value={active.note || ""}
                      onChange={(e) => save({ ...active, note: e.target.value }, false)}
                    />
                    <input
                      placeholder="Tags, comma separated"
                      aria-label="Tags"
                      value={active.tags || ""}
                      onChange={(e) => save({ ...active, tags: e.target.value }, false)}
                    />
                    {swatches}
                    {!!active.segments?.length && (
                      <div className="bk-line">
                        {styles.map((k) => (
                          <button key={k} aria-pressed={active.kind === k} onClick={() => save({ ...active, kind: k })}>
                            {k}
                          </button>
                        ))}
                      </div>
                    )}
                    {active.sketch ? (
                      <Sketch key={active.id} mark={active} color={color} save={save} />
                    ) : (
                      <button
                        onClick={() => {
                          paint(colors.Ink);
                          save({ ...active, sketch: [] });
                        }}
                      >
                        Attach sketch
                      </button>
                    )}
                    {!!active.segments?.length && (
                      <button
                        onClick={() => {
                          close();
                          attach(active.id);
                        }}
                      >
                        Change passage
                      </button>
                    )}
                    {active.review && <button onClick={() => save({ ...active, review: false })}>Keep this placement</button>}
                    {active.points && (
                      <label>
                        Drawing size
                        <input
                          type="range"
                          min=".25"
                          max="2"
                          step=".05"
                          defaultValue="1"
                          onPointerDown={(e) => (e.currentTarget.dataset.base = JSON.stringify(active.points))}
                          onChange={(e) => {
                            const points: [number, number][] = JSON.parse(e.target.dataset.base || JSON.stringify(active.points));
                            const [a, b] = points[0],
                              factor = +e.target.value;
                            save({ ...active, points: points.map(([x, y]) => [a + (x - a) * factor, b + (y - b) * factor]) });
                          }}
                        />
                      </label>
                    )}
                    <button
                      onClick={() =>
                        void copyToClipboard(location.origin + "/books/read/" + file + "#" + active.id, "link")
                      }
                    >
                      {copyFeedback?.target === "link" && copyFeedback.status === "copied"
                        ? "Copied"
                        : "Copy passage link"}
                    </button>
                    <button
                      onClick={() => {
                        save({ ...active, deleted: true });
                        close();
                      }}
                    >
                      Delete {active.kind.toLowerCase()}
                    </button>
                  </>
                )}
              </aside>
            )}
          </div>
          {copyFeedback && (
            <div className="bk-line" role="status" aria-live="polite">
              {copyFeedback.message}
            </div>
          )}
          {!!accumulated.length && !selected.length && (
            <div className="bk-line" role="status">
              Select more text on any page or chapter.<button onClick={() => add("Highlight")}>Highlight saved range</button>
              <button onClick={() => accumulate([])}>Discard range</button>
            </div>
          )}
          {relink ? (
            <div className="bk-tools">
              {selected.length ? (
                <button onClick={() => add("Highlight")}>Attach to this passage</button>
              ) : (
                "Select a new passage"
              )}
              <button onClick={close}>Cancel</button>
            </div>
          ) : selected.length > 0 ? (
            <div className="bk-tools" onMouseDown={(e) => e.preventDefault()}>
              {styles.map((k) => (
                <button key={k} onClick={() => add(k)}>
                  {k}
                </button>
              ))}
              <button onClick={() => add("Highlight", true)}>Note</button>
              <button
                onClick={() => {
                  accumulate([...accumulated, ...selected]);
                  clear();
                }}
              >
                Extend selection
              </button>
              <button
                onClick={() => void copyToClipboard(selected.map((s) => s.quote).join(" "), "selection")}
              >
                {copyFeedback?.target === "selection" && copyFeedback.status === "copied" ? "Copied" : "Copy"}
              </button>
              {swatches}
              <button onClick={clear}>Cancel</button>
            </div>
          ) : tool ? (
            <div className="bk-tools">
              <strong>{tool}</strong>
              {tool === "Lasso" &&
                (!grouped.length ? (
                  <>
                    <span>Circle drawings to select</span>
                    <button onClick={() => setGroup(marks.filter((m) => m.page === page && m.points).map((m) => m.id))}>
                      Select all drawings
                    </button>
                  </>
                ) : (
                  <>
                    <span role="status">{grouped.length} selected</span>
                    <button onClick={() => batch(transformGroup(grouped, 0, 0, 0.9))}>Smaller</button>
                    <button onClick={() => batch(transformGroup(grouped, 0, 0, 1.1))}>Larger</button>
                    <button
                      onClick={() => {
                        batch(grouped.map((m) => ({ ...m, deleted: true })));
                        setGroup([]);
                      }}
                    >
                      Delete selection
                    </button>
                  </>
                ))}
              {historyButtons}
              <button onClick={close}>Done</button>
            </div>
          ) : (
            <footer>
              {previous && (
                <button
                  aria-label="Previous location"
                  onClick={() => {
                    go(...previous);
                    remember(undefined);
                  }}
                >
                  ↩
                </button>
              )}
              <button aria-label="Previous page" onClick={() => turn(-1)}>
                <Icon name="chevron-left" />
              </button>
              <div className="bk-progress">
                <span className="bk-progress-label" aria-live="polite">
                  {preview != null
                    ? (pdf ? "Page " : "Section ") + (previewSection + 1) + " of " + total
                    : paginated
                      ? "Page " + leaf[0] + " of " + leaf[1]
                      : (pdf ? "Page " : "Section ") + (page + 1) + " of " + total}
                  {paginated && preview == null && <small> · Section {page + 1} of {total}</small>}
                </span>
                <input
                  aria-label="Book position"
                  aria-valuetext={(pdf ? "Page " : "Section ") + (previewSection + 1) + " of " + total}
                  type="range"
                  min="0"
                  max={total - 1}
                  value={previewSection}
                  onPointerDown={() => scrub(page)}
                  onChange={(e) => (preview == null ? go(+e.target.value, 0, true) : scrub(+e.target.value))}
                  onPointerUp={(e) => {
                    scrub(undefined);
                    go(+e.currentTarget.value, 0, true);
                  }}
                  onPointerCancel={() => scrub(undefined)}
                />
              </div>
              <button aria-label="Next page" onClick={() => turn(1)}>
                <Icon name="chevron-right" />
              </button>
              <button onClick={() => pane("Notebook")}>Notes{marks.length ? " · " + marks.length : ""}</button>
            </footer>
          )}
        </>
      )}
    </section>
  );
}
