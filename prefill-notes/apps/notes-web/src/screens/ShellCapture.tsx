import { modKey } from "../platform";

import type { useShellController } from "./useShellController";

export function ShellCapture({ c }: { c: ReturnType<typeof useShellController> }) {
  const {
    capture,
    setCapture,
    captureText,
    setCaptureText,
    saveCapture,
  } = c;
  return (
    <>{capture && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Quick capture"
          className="fixed inset-0 z-[75] flex items-start justify-center bg-ink/25 px-3 pt-[12dvh]"
          onPointerDown={(e) => e.target === e.currentTarget && setCapture(false)}
        >
          <div className="notch w-full max-w-[520px] border border-ink bg-paper shadow-[4px_4px_0_var(--color-ink)]">
            <div className="flex items-center gap-2 border-b border-hair px-3.5 py-2.5">
              <span aria-hidden className="inline-block size-2.5 border border-ink bg-[var(--brand)]" />
              <strong className="text-[13.5px]">Quick capture</strong>
              <span className="ml-auto font-mono text-[10.5px] text-muted">saved as a new note</span>
            </div>
            <textarea
              autoFocus
              aria-label="Capture a thought"
              value={captureText}
              onChange={(e) => setCaptureText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setCapture(false);
                } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  saveCapture();
                }
              }}
              rows={5}
              placeholder="What's on your mind? The first line becomes the title."
              className="block w-full resize-none bg-transparent px-3.5 py-3 text-[16px] leading-[1.5] outline-none placeholder:text-muted"
            />
            <div className="flex flex-wrap items-center gap-2 border-t border-hair px-3.5 py-2.5">
              <span className="font-mono text-[10.5px] text-muted">
                <span className="kbd">{modKey}</span> <span className="kbd">Enter</span> save · <span className="kbd">Esc</span> cancel
              </span>
              <button type="button" className="action ml-auto" onClick={() => setCapture(false)}>
                Cancel
              </button>
              <button type="button" className="action primary" disabled={!captureText.trim()} onClick={saveCapture}>
                Save note
              </button>
            </div>
          </div>
        </div>
      )}</>
  );
}
