import { transformGroup } from "./geometry";

import { Icon } from "../../icons";
import { type CSSProperties } from "react";

import { styles } from "./reader-tools";
import type { useReaderController } from "./useReaderController";

export function ReaderActions({ c }: { c: ReturnType<typeof useReaderController> }) {
  const {
    pdf,
    leaf,
    page,
    previous,
    remember,
    accumulated,
    accumulate,
    relink,
    setGroup,
    tool,
    selected,
    preview,
    scrub,
    marks,
    total,
    paginated,
    clear,
    close,
    pane,
    grouped,
    batch,
    add,
    go,
    turn,
    swatches,
    historyButtons,
    previewSection,
  } = c;
  return (
    <>{relink ? (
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
              <button onClick={() => void c.copyToClipboard(selected.map((s) => s.quote).join(" "), "selection")}>{c.copyLabel("selection", "Copy")}</button>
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
                    go(previous[0], previous[1]);
                    remember(undefined);
                  }}
                >
                  ↩
                </button>
              )}
              <button aria-label="Previous page" onClick={() => turn(-1)}>
                <Icon name="chevron-left" />
              </button>
              <div className="bk-progress" style={{ "--chapter-progress": (total > 1 ? previewSection / (total - 1) * 100 : 0) + "%" } as CSSProperties}>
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
          )}</>
  );
}
