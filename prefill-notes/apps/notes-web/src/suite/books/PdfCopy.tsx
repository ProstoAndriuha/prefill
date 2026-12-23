import { useEffect, useState } from "react";
import { pdfjs } from "../../notes/pdfjs";
import type { Library } from "./library";
import type { Mark } from "./model";
import { download, type Item } from "../storage";
export function PdfCopy({ item, lib, marks }: { item: Item; lib: Library; marks: Mark[] }) {
  const [include, set] = useState(true),
    [url, preview] = useState(""),
    [page, go] = useState(0),
    [total, count] = useState(0),
    [error, fail] = useState("");
  const [file, ready] = useState<Blob>();
  useEffect(() => {
    let dead = false;
    void import("./export")
      .then((m) =>
        m.exportPdf(
          lib,
          item,
          marks.map((m) => (include ? m : { ...m, note: undefined, sketch: undefined })),
        ),
      )
      .then((blob) => {
        if (!dead) ready(blob);
      })
      .catch((e) => {
        if (!dead) fail(e.message);
      });
    return () => {
      dead = true;
    };
  }, [include, lib, item, marks]);
  useEffect(() => {
    if (!file) return;
    let dead = false,
      dispose = () => {};
    void (async () => {
      const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
      dispose = () => void task.destroy();
      const doc = await task.promise;
      if (dead) {
        dispose();
        return;
      }
      count(doc.numPages);
      const p = await doc.getPage(page + 1);
      const cv = document.createElement("canvas"),
        viewport = p.getViewport({
          scale: Math.min(540 / p.getViewport({ scale: 1 }).width, 820 / p.getViewport({ scale: 1 }).height),
        });
      cv.width = viewport.width;
      cv.height = viewport.height;
      await p.render({ canvas: cv, viewport }).promise;
      if (!dead) preview(cv.toDataURL());
    })().catch((e) => {
      if (!dead) fail(e.message);
    });
    return () => {
      dead = true;
      dispose();
    };
  }, [file, page]);
  return (
    <>
      <label>
        <span>
          <input
            type="checkbox"
            checked={include}
            onChange={() => {
              set(!include);
              ready(undefined);
              preview("");
              go(0);
            }}
          />{" "}
          Include private comments and sketches
        </span>
      </label>
      {error ? (
        <p role="alert">{error}</p>
      ) : !url ? (
        <p role="status">Preparing copy…</p>
      ) : (
        <>
          <img src={url} alt={"Annotated page " + (page + 1)} style={{ maxHeight: "45dvh", objectFit: "contain" }} />
          <div className="bk-line">
            <button disabled={!page} onClick={() => go(page - 1)}>
              Previous
            </button>
            {page + 1} / {total}
            <button disabled={page + 1 >= total} onClick={() => go(page + 1)}>
              Next
            </button>
          </div>
          <button
            className="bk-primary"
            onClick={() => file && download(item.data.name.replace(/\.pdf$/i, "") + " – annotated.pdf", file)}
          >
            Download copy
          </button>
        </>
      )}
    </>
  );
}
