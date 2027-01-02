import type { useReaderController } from "./useReaderController";

import { Contents } from "./Contents";

export function ReaderPanelContents({ c, source }: { c: ReturnType<typeof useReaderController>; source: NonNullable<ReturnType<typeof useReaderController>["source"]> }) {
  const {
    pin,
    pinContents,
    panel,
    page,
    close,
    go,
  } = c;
  return (
    <>{panel === "Contents" && (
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
                )}</>
  );
}
