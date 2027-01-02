import type { useReaderController } from "./useReaderController";

import { PdfCopy } from "./PdfCopy";

export function ReaderPanelPdfCopy({ c }: { c: ReturnType<typeof useReaderController> }) {
  const {
    item,
    lib,
    panel,
    placed,
  } = c;
  return (
    <>{panel === "PDF copy" && <PdfCopy lib={lib} item={item} marks={placed} />}</>
  );
}
