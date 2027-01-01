import { Icon } from "../icons";

import { isCanvas, isPdfPage } from "../notes/page";

import { formatBytes } from "../format";

import { Dither } from "../ui";

import { StorageBar, Cell, Readout } from "./shell-tools";
import type { useShellController } from "./useShellController";

export function ShellFooter({ c }: { c: ReturnType<typeof useShellController> }) {
  const {
    me,
    onOpenSecurity,
    notes,
    cm,
    phoneView,
    plan,
    page,
    openSettings,
    where,
    saving,
    saveText,
    words,
    pageActions,
  } = c;
  return (
    <footer data-editor={phoneView === "page"} data-save={notes.save.kind} data-recovery={me.user.recovery_key_set} className="flex h-[calc(2rem+env(safe-area-inset-bottom))] max-sm:h-[calc(2.75rem+env(safe-area-inset-bottom))] shrink-0 pb-[env(safe-area-inset-bottom)] items-stretch overflow-hidden border-t border-hair bg-side font-mono text-[12px] whitespace-nowrap [&>*]:shrink-0 [&>.crumb]:shrink">
        <span role="status" aria-live="polite" title={saveText} className="flex w-10 items-center justify-center bg-ink text-paper">
          {saving ? <Dither className="size-4 [--px:2px]" /> : <Icon name={notes.save.kind === "saved" ? "check" : "alert"} />}
        </span>
        <span className={`flex min-w-0 items-center truncate px-2.5 text-muted ${notes.save.kind === "saved" ? "max-sm:hidden" : ""}`} title={saveText}>
          {notes.save.kind === "saved" ? "Saved" : notes.save.kind === "error" ? "Not saved" : saveText}
        </span>
        {notes.save.kind === "error" && plan.storage_used_bytes >= plan.storage_limit_bytes && (
          <Cell icon="disk" strong label="Out of storage: see plans" onClick={() => onOpenSecurity("plan")} />
        )}

        {page ? (
          <>
            <span
              className="crumb flex min-w-0 max-w-[48ch] items-center gap-1.5 px-2.5 text-muted max-sm:hidden"
              title={[...where, page.data.title || "Untitled"].join(" / ")}
            >
              <Icon name="file" />
              <span className="truncate">
                {where.map((n) => `${n} / `).join("")}
                <span className="text-ink">{page.data.title || "Untitled"}</span>
              </span>
            </span>
            {words !== null && (
              <Readout
                className="max-sm:hidden"
                icon={isCanvas(page.data) ? "canvas" : "lines"}
                label={isCanvas(page.data) ? "Words in the drawing" : isPdfPage(page.data) ? "Words highlighted" : "Words"}
              >
                {`${words.toLocaleString()} ${words === 1 ? "word" : "words"}`}
              </Readout>
            )}
            {pageActions && (
              <Cell
                icon="more"
                label="Page actions"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  cm.at(r.left, r.top, pageActions);
                }}
              />
            )}
          </>
        ) : (
          <>
            <Readout icon="folder" label="Folders" className="max-sm:hidden">
              {`${notes.notebooks.length} ${notes.notebooks.length === 1 ? "folder" : "folders"}`}
            </Readout>
            <Readout icon="file" label="Pages" className="max-sm:hidden">
              {`${notes.pages.length} ${notes.pages.length === 1 ? "page" : "pages"}`}
            </Readout>
          </>
        )}

        <span className="!shrink min-w-0 flex-1" />

        {!me.user.recovery_key_set && (
          <Cell
            icon="key"
            strong
            label="You have no recovery key. If you forget your password your notes are lost. Make one."
            onClick={() => onOpenSecurity("recovery")}
          />
        )}
        <button
          type="button"
          onClick={() => onOpenSecurity("plan")}
          className={`flex items-center gap-2 px-2.5 hover:bg-hair/60 ${plan.storage_used_bytes / plan.storage_limit_bytes >= 0.8 ? "font-semibold text-ink" : "text-muted"}`}
          title={`${plan.name} plan: ${formatBytes(plan.storage_used_bytes)} of ${formatBytes(plan.storage_limit_bytes)}. Open plan and storage.`}
        >
          <Icon name="disk" />
          <span className="w-16 max-sm:w-10">
            <StorageBar used={plan.storage_used_bytes} limit={plan.storage_limit_bytes} segments={10} />
          </span>
          <span className="hidden text-ink sm:inline">{formatBytes(plan.storage_used_bytes)}</span>
        </button>
        <span className="contents md:hidden">
          <Cell icon="settings" label="Settings" onClick={openSettings} />
        </span>
      </footer>
  );
}
