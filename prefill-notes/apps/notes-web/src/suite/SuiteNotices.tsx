import { Review } from "./Review";
import { resume, cancelUpload, download } from "./storage";
import { local } from "./local";
import { Modal } from "./Modal";

import type { SuiteModel } from "./useSuiteController";

export function SuiteNotices({ model }: { model: SuiteModel }) {
  const {
    onOpenSecurity,
    review,
    reviewing,
    names,
    say,
    error,
    fail,
    askConfirm,
    current,
    pending,
    timer,
    key,
    replace,
    act,
    usage,
    flush,
    uploads,
    transferring,
    busy,
    uploadState,
    setUploadPct,
    report,
    checkUploads,
    cancelActiveUpload,
    used,
    limit,
    attach,
    account,
  } = model;
  return (
<>
{uploadState && (
        <div
          className="upload-toast"
          role="status"
          aria-live="polite"
        >
          <div className="upload-toast-head">
            <svg className="drive-upload-progress" width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="16" cy="16" r="14" opacity=".15" />
              <circle cx="16" cy="16" r="14" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - 100 * (uploadState.pct ?? .25)} transform="rotate(-90 16 16)" />
              <path d="M16 23V10m-5 5 5-5 5 5" />
            </svg>
            <div className="upload-toast-copy">
              <strong title={uploadState.name}>{uploadState.cancelling ? "Cancelling…" : uploadState.name}</strong>
              <span>
                {uploadState.done + 1 <= uploadState.total ? `${Math.min(uploadState.done + 1, uploadState.total)} of ${uploadState.total}` : `${uploadState.done} of ${uploadState.total}`}
                {uploadState.pct != null ? ` · ${Math.round(uploadState.pct * 100)}%` : ""}
              </span>
            </div>
            <button type="button" className="upload-toast-cancel" disabled={uploadState.cancelling} onClick={cancelActiveUpload}>
              {uploadState.cancelling ? "Stopping…" : "Cancel"}
            </button>
          </div>
          <div
            className="upload-toast-bar"
            role="progressbar"
            aria-label={`Uploading ${uploadState.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={uploadState.pct == null ? undefined : Math.round(uploadState.pct * 100)}
          >
            <i
              className={uploadState.pct == null ? "is-indeterminate" : undefined}
              style={uploadState.pct == null ? undefined : { width: `${Math.max(4, Math.min(100, Math.round(uploadState.pct * 100)))}%` }}
            />
          </div>
        </div>
      )}
      {error && (
        <div role="alert" className="inline-error">
          {error} <button onClick={() => (pending.current ? act(flush) : location.reload())}>Retry</button>
          <button type="button" onClick={() => fail("")}>Dismiss</button>
          {pending.current && (
            <button
              onClick={() => {
                const draft = pending.current;
                if (draft) download(draft.data.name + ".json", new Blob([JSON.stringify(draft.data)]));
              }}
            >
              Export unsaved draft
            </button>
          )}
          {pending.current && (
            <button
              onClick={() => {
                void (async () => {
                  if (await askConfirm("Discard local edits and load the saved item?", "Discard")) {
                    const draft = pending.current;
                    pending.current = null;
                    clearTimeout(timer.current);
                    if (draft) void local.remove(key + draft.id).then(() => location.reload());
                  }
                })();
              }}
            >
              Discard local edits
            </button>
          )}
        </div>
      )}
      {uploads.map((k) => (
        <div key={k} className="tools">
          Interrupted upload
          <button
            disabled={transferring}
            onClick={() =>
              act(async () => {
                busy(true);
                try {
                  const i = await resume(k, report);
                  replace(i);
                  if (current) attach(i.id);
                  say("");
                  await usage();
                } finally {
                  busy(false);
                  setUploadPct(null);
                  await checkUploads();
                }
              })
            }
          >
            Resume
          </button>
          <button
            disabled={transferring}
            onClick={() =>
              act(async () => {
                await cancelUpload(k);
                await checkUploads();
                await usage();
              })
            }
          >
            Discard
          </button>
        </div>
      ))}
      {used <= limit && used >= limit * 0.8 && (
        <div role="status" className="tools">
          {used === limit ? "Storage full" : Math.floor((used / limit) * 100) + "% of storage used"}{" "}
          <button onClick={() => account(() => onOpenSecurity("plan"))}>Manage storage</button>
        </div>
      )}
      {used > limit && (
        <div role="alert">
          Over the storage limit. Download or remove items before cleanup. <button onClick={() => account(() => onOpenSecurity("plan"))}>View deadline</button>
          <button onClick={() => reviewing(true)}>Review cleanup</button>
        </div>
      )}
      {review && (
        <Modal close={() => reviewing(false)}>
          <Review names={names.current} limit={limit} />
        </Modal>
      )}
</>
  );
}
