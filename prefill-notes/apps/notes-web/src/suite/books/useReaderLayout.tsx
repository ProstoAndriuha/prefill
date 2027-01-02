import { reattach } from "./anchors";

import { useEffect } from "react";
import { pdfjs } from "../../notes/pdfjs";

import { selection, type Source } from "./Page";
import { type Reading } from "./model";

import { parseEpub } from "./epub";

import type { ReaderProps } from "./useReaderState";
import type { useReaderState } from "./useReaderState";

export function useReaderLayout(previous: ReaderProps & ReturnType<typeof useReaderState>) {
  const {
    item,
    lib,
    book,
    pdf,
    source,
    setSource,
    fail,
    panel,
    page,
    setPage,
    hide,
    tool,
    selected,
    select,
    character,
    currentPage,
    scroll,
    pos,
    pending,
    update,
  } = previous;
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

  return {

  };
}
