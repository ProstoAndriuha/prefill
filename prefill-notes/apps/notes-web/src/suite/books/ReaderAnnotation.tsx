import { Sketch } from "./Sketch";

import { title, colors } from "./model";

import { styles } from "./reader-tools";
import type { useReaderController } from "./useReaderController";

export function ReaderAnnotation({ c, source }: { c: ReturnType<typeof useReaderController>; source: NonNullable<ReturnType<typeof useReaderController>["source"]> }) {
  const {
    item,
    book,
    file,
    attach,
    color,
    paint,
    active,
    close,
    save,
    swatches,
  } = c;
  return (
    <>{active && (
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
                          void c.copyToClipboard(
                            active.quote + " — " + title(item, book) + ", " + source.labels[active.page], "citation",
                          )
                        }
                      >
                        {c.copyLabel("citation", "Copy with citation")}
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
                        void c.copyToClipboard(location.origin + "/books/read/" + file + "#" + active.id, "link")
                      }
                    >
                      {c.copyLabel("link", "Copy passage link")}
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
                )}</>
  );
}
