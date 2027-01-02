import { colors } from "./model";

import type { ReaderProps } from "./useReaderState";
import type { useReaderState } from "./useReaderState";
import type { useReaderLayout } from "./useReaderLayout";
import type { useReaderMarks } from "./useReaderMarks";
import type { useReaderPosition } from "./useReaderPosition";
import type { useReaderNavigation } from "./useReaderNavigation";
import type { useReaderShortcuts } from "./useReaderShortcuts";

export function useReaderControls(previous: ReaderProps & ReturnType<typeof useReaderState> & ReturnType<typeof useReaderLayout> & ReturnType<typeof useReaderMarks> & ReturnType<typeof useReaderPosition> & ReturnType<typeof useReaderNavigation> & ReturnType<typeof useReaderShortcuts>) {
  const {
    page,
    prefs,
    color,
    paint,
    preview,
    undo,
    redo,
    active,
    total,
    continuous,
    spread,
    save,
    changeHistory,
  } = previous;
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

  return {
    pages,
    swatches,
    historyButtons,
    previewSection,
  };
}
