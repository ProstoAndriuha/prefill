import { cachedCover, rememberCover } from "./Discover";

import { type DiscoveryBook } from "./catalog";
import { BASE } from "../../base";

import { safeBookFilename } from "./books-tools";
import type { BooksProps } from "./useBooksState";
import type { useBooksState } from "./useBooksState";
import type { useBooksLibrary } from "./useBooksLibrary";
import type { useBooksUpload } from "./useBooksUpload";

export function useBooksAcquisition(previous: BooksProps & ReturnType<typeof useBooksState> & ReturnType<typeof useBooksLibrary> & ReturnType<typeof useBooksUpload>) {
  const {
    prepareController,
    setEdition,
    setEditionError,
    busy,
    status,
    receive,
  } = previous;
  async function acquire(book: DiscoveryBook, read: boolean) {
    if (busy) return;
    setEditionError("");
    status("Preparing edition…");
    const controller = new AbortController();
    prepareController.current = controller;
    try {
      const response = await fetch(book.provider ? book.file : BASE + book.file, {
        signal: controller.signal,
        credentials: "same-origin",
        headers: { "x-prefill-app": "drive" },
      });
      if (response.status === 429) throw Error("The library is busy. Please try again later.");
      if (!response.ok) throw Error("This edition could not be loaded. Try again when connected.");
      const blob = await response.blob();
      const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (signature[0] !== 0x50 || signature[1] !== 0x4b) throw Error("This edition is unavailable. Try again later.");
      const file = new File([blob], safeBookFilename(book.title), { type: "application/epub+zip" });
      // Keep a small copy of the cover with the encrypted reading record for offline shelves.
      let cover: string | undefined;
      const coverPath = book.coverUrl || (book.cover ? BASE + book.cover : "");
      if (coverPath) {
        const coverController = new AbortController();
        const abortCover = () => coverController.abort();
        controller.signal.addEventListener("abort", abortCover, { once: true });
        const coverTimeout = window.setTimeout(abortCover, 2500);
        try {
          let image = cachedCover(coverPath);
          if (!image) {
            const imageResponse = await fetch(coverPath, {
              signal: coverController.signal,
              credentials: "same-origin",
              headers: { "x-prefill-app": "drive" },
            });
            if (imageResponse.ok) {
              image = await imageResponse.blob();
              if (image.type.startsWith("image/")) rememberCover(coverPath, image);
            }
          }
          if (image) {
            const bitmap = await createImageBitmap(image);
            const canvas = document.createElement("canvas");
            canvas.width = 240;
            canvas.height = Math.round((bitmap.height * 240) / bitmap.width);
            canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close();
            cover = canvas.toDataURL("image/jpeg", 0.8);
          }
        } catch {
          /* A missing cover does not prevent reading. */
        } finally {
          window.clearTimeout(coverTimeout);
          controller.signal.removeEventListener("abort", abortCover);
        }
      }
      controller.signal.throwIfAborted();
      setEdition(undefined);
      await receive([file], { edition: book, read, cover });
    } catch (error) {
      if (!controller.signal.aborted)
        setEditionError(error instanceof Error ? error.message : "This edition could not be loaded. Try again.");
    } finally {
      if (prepareController.current === controller) prepareController.current = null;
      status("");
    }
  }

  return {
    acquire,
  };
}
