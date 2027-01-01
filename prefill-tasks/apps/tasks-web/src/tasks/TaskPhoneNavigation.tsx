import { useEffect } from "react";
import { ViewIcon } from "./pixels";
import { counts as countAll, type View } from "./views";


export function PhoneTabs({ tab, moreOpen, go, onAdd, onMore }: { tab: string; moreOpen: boolean; go: (v: View) => void; onAdd: () => void; onMore: () => void }) {
  const item = "flex min-h-[56px] min-w-0 flex-1 flex-col items-center justify-center gap-1 font-mono text-[10.5px]";
  return (
    <nav aria-label="Views" className="safe-bottom relative flex flex-none items-stretch border-t border-hair bg-side">
      <button type="button" aria-current={tab === "today" ? "page" : undefined} onClick={() => go({ kind: "today" })} className={`${item} ${tab === "today" ? "font-semibold text-ink shadow-[inset_0_3px_0_var(--brand)]" : "text-muted"}`}>
        <ViewIcon name="today" size={20} />
        Today
      </button>
      <button type="button" aria-current={tab === "upcoming" ? "page" : undefined} onClick={() => go({ kind: "upcoming" })} className={`${item} ${tab === "upcoming" ? "font-semibold text-ink shadow-[inset_0_3px_0_var(--brand)]" : "text-muted"}`}>
        <ViewIcon name="upcoming" size={20} />
        Upcoming
      </button>
      <button type="button" aria-current={tab === "lists" ? "page" : undefined} onClick={() => go({ kind: "lists" })} className={`${item} ${tab === "lists" ? "font-semibold text-ink shadow-[inset_0_3px_0_var(--brand)]" : "text-muted"}`}>
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" stroke="currentColor" strokeWidth="2">
          <path d="M2 4h3m2 0h11M2 10h3m2 0h11M2 16h3m2 0h11" />
        </svg>
        Lists
      </button>
      <span className="phone-tab-add">
        <button type="button" onClick={onAdd} aria-label="New task" title="New task">
          <svg width="20" height="20" viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden>
            <path d="M4 1h2v8H4zM1 4h8v2H1z" fill="currentColor" />
          </svg>
        </button>
      </span>
      <button type="button" aria-current={tab === "calendar" ? "page" : undefined} onClick={() => go({ kind: "calendar" })} className={`${item} ${tab === "calendar" ? "font-semibold text-ink shadow-[inset_0_3px_0_var(--brand)]" : "text-muted"}`}>
        <ViewIcon name="calendar" size={20} />
        Calendar
      </button>
      <button type="button" aria-current={tab === "more" ? "page" : undefined} aria-expanded={moreOpen} onClick={onMore} className={`${item} ${tab === "more" ? "font-semibold text-ink shadow-[inset_0_3px_0_var(--brand)]" : "text-muted"}`}>
        <span aria-hidden className="flex size-4 flex-col items-center justify-center gap-[3px]">
          <i className={`block h-[2.5px] w-4 ${tab === "more" ? "bg-ink" : "bg-current"}`} />
          <i className={`block h-[2.5px] w-4 ${tab === "more" ? "bg-ink" : "bg-current"}`} />
          <i className={`block h-[2.5px] w-4 ${tab === "more" ? "bg-ink" : "bg-current"}`} />
        </span>
        More
      </button>
    </nav>
  );
}

export /** The phone's More sheet: the less frequent places, planning and settings. */
function PhoneMore({
  counts,
  onClose,
  onGo,
  onSettings,
  onWeekly,
  onPlan,
}: {
  counts: ReturnType<typeof countAll>;
  onClose: () => void;
  onGo: (v: View) => void;
  onSettings: () => void;
  onWeekly: () => void;
  onPlan: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  const row = "flex min-h-12 w-full items-center gap-3 border-b border-hair px-4 text-left text-[15px] last:border-b-0 hover:bg-paper";
  return (
    <div className="phone-more-sheet" role="dialog" aria-modal="true" aria-label="More" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div>
        <div className="flex items-center justify-between border-b border-hair px-4 py-2.5">
          <strong className="text-[15px]">More</strong>
          <button type="button" aria-label="Close" onClick={onClose} className="size-10 text-xl">
            ×
          </button>
        </div>
        <button type="button" className={row} onClick={() => onGo({ kind: "inbox" })}>
          Inbox <span className="ml-auto font-mono text-[12px] text-muted">{counts.inbox}</span>
        </button>
        <button type="button" className={row} onClick={() => onGo({ kind: "logbook" })}>
          Logbook
        </button>
        <button type="button" className={row} onClick={() => onGo({ kind: "lists" })}>
          Lists &amp; tags
        </button>
        <button type="button" className={row} onClick={onPlan}>
          Plan my day
        </button>
        <button type="button" className={row} onClick={onWeekly}>
          Weekly review
        </button>
        <button type="button" className={row} onClick={onSettings}>
          Account &amp; settings
        </button>
      </div>
    </div>
  );
}
