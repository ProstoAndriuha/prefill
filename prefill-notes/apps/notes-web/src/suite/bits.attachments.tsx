import { useEffect, useState } from "react";
import { bytes, describeAttachmentError, isFile, type AttachmentFailure, type Item } from "./storage";
import { kindOf, FileGlyph } from "./bits.glyphs.tsx";

export type AttachmentImageState = { url: string; loading: boolean; failed: AttachmentFailure | null; retry: () => void };

/** Decrypt an image item to an object URL, keeping the reason when it cannot be loaded. */
export function useAttachmentImage(item: Item | undefined): AttachmentImageState {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState<AttachmentFailure | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const key = item ? `${item.id}:${item.version}:${attempt}` : "";
  useEffect(() => {
    let live = true;
    let href = "";
    setUrl("");
    setFailed(null);
    if (!item || !isFile(item) || kindOf(item) !== "image" || item.data.driveTrash) return;
    setLoading(true);
    bytes(item).then(
      (b) => {
        if (!live) return;
        href = URL.createObjectURL(new Blob([b as BlobPart], { type: item.data.mime || "image/*" }));
        setUrl(href);
        setLoading(false);
      },
      (e) => {
        if (!live) return;
        setFailed(describeAttachmentError(e));
        setLoading(false);
      },
    );
    return () => {
      live = false;
      if (href) URL.revokeObjectURL(href);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { url, loading, failed, retry: () => setAttempt((n) => n + 1) };
}

/** Decrypt an image item to an object URL for thumbnails and previews. */
export function useImageUrl(item: Item | undefined): string {
  return useAttachmentImage(item).url;
}

/** A clear explanation when a file cannot be shown, with the actions that can fix it. */
export function AttachmentErrorNotice({ failure, onRetry, onDownload }: { failure: AttachmentFailure; onRetry?: () => void; onDownload?: () => void }) {
  return (
    <div className="attach-error" role="alert">
      <div className="attach-error-copy">
        <strong>{failure.title}</strong>
        <span>{failure.detail}</span>
      </div>
      {(onRetry && failure.canRetry) || onDownload ? (
        <div className="attach-error-actions">
          {onRetry && failure.canRetry && (
            <button type="button" className="solid" onClick={onRetry}>
              Try again
            </button>
          )}
          {onDownload && (
            <button type="button" onClick={onDownload}>
              Download
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function ImageThumb({ item, className = "" }: { item: Item; className?: string }) {
  const url = useImageUrl(item);
  if (!url) return <FileGlyph kind="image" size={20} tile />;
  return <img src={url} alt="" className={`file-thumb ${className}`} draggable={false} />;
}
