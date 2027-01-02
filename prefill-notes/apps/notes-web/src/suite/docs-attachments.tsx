import { useEffect, useState } from "react";
import { formatBytes } from "../format";
import { fileKind } from "../notes/files";
import { base64ToBytes, type SharedAttachment } from "./share";
import { isFile, type Item } from "./storage";
import { AttachmentErrorNotice, useAttachmentImage } from "./bits";
import { AppGlyph } from "../AppMenu";

export function EditorAttachment({
  id,
  editable,
  deleteNode,
  items,
  onOpen,
}: {
  id: string;
  editable: boolean;
  deleteNode: () => void;
  items: Item[];
  onOpen?: (id: string) => void;
}) {
  const item = items.find((i) => i.id === id);
  const missing = !item || item.data.driveTrash;
  const name = item?.data.name || "Attachment";
  const mime = item?.data.mime || "";
  const isImage = !!item && isFile(item) && fileKind(mime, name) === "image";
  const image = useAttachmentImage(item && !missing && isImage ? item : undefined);

  const removeButton = editable ? (
    <button
      type="button"
      className="doc-attach__btn"
      aria-label={`Remove ${name}`}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        deleteNode();
      }}
    >
      Remove
    </button>
  ) : null;

  if (missing) {
    return (
      <div className="doc-attach doc-attach--missing">
        <span>This attachment is unavailable or in the Trash.</span>
        {removeButton}
      </div>
    );
  }

  if (isImage) {
    return (
      <figure className="doc-attach doc-attach--image">
        {image.url ? (
          <img src={image.url} alt={name} />
        ) : image.failed ? (
          <div className="doc-attach__loading doc-attach__failed">
            <AttachmentErrorNotice failure={image.failed} onRetry={image.retry} />
          </div>
        ) : (
          <div className="doc-attach__loading">Decrypting image…</div>
        )}
        <figcaption>
          <span className="doc-attach__name">{name}</span>
          <span className="doc-attach__actions">
            {onOpen && (
              <button
                type="button"
                className="doc-attach__btn"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpen(id);
                }}
              >
                Open
              </button>
            )}
            {removeButton}
          </span>
        </figcaption>
      </figure>
    );
  }

  return (
    <div className="doc-attach doc-attach--file">
      <span className="doc-attach__icon" aria-hidden>
        <AppGlyph id="drive" />
      </span>
      <span className="doc-attach__meta">
        <b>{name}</b>
        <small>
          {mime || "File"}
          {item.data.size ? ` · ${formatBytes(item.data.size)}` : ""}
        </small>
      </span>
      {onOpen && (
        <button
          type="button"
          className="doc-attach__btn"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpen(id);
          }}
        >
          Open
        </button>
      )}
      {removeButton}
    </div>
  );
}

export function SharedAttachmentView({ attachment, id }: { attachment?: SharedAttachment; id: string }) {
  const [url, setUrl] = useState("");
  const mime = attachment?.mime || "";
  const name = attachment?.name || "Attachment";
  const isImage = !!attachment && fileKind(mime, name) === "image";

  useEffect(() => {
    if (!attachment) return;
    const blob = new Blob([base64ToBytes(attachment.data) as BlobPart], { type: mime || "application/octet-stream" });
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [attachment, mime]);

  if (!attachment) {
    return (
      <div className="doc-attach doc-attach--missing">
        <span>This attachment isn’t in the shared snapshot yet. Ask the owner to update the shared view.</span>
      </div>
    );
  }

  if (isImage) {
    return (
      <figure className="doc-attach doc-attach--image">
        {url ? <img src={url} alt={name} /> : <div className="doc-attach__loading">Opening image…</div>}
        <figcaption>
          <span className="doc-attach__name">{name}</span>
          <span className="doc-attach__actions">
            {url && (
              <a className="doc-attach__btn" href={url} download={name}>
                Download
              </a>
            )}
          </span>
        </figcaption>
      </figure>
    );
  }

  return (
    <div className="doc-attach doc-attach--file">
      <span className="doc-attach__icon" aria-hidden>
        <AppGlyph id="drive" />
      </span>
      <span className="doc-attach__meta">
        <b>{name}</b>
        <small>
          {mime || "File"} · {formatBytes(attachment.size)}
        </small>
      </span>
      {url && (
        <a className="doc-attach__btn" href={url} download={name}>
          Download
        </a>
      )}
      <span className="sr-only">{id}</span>
    </div>
  );
}
