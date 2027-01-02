import { ChevronDown } from "../../../../../prefill-web/src/shared/ChevronDown";
import { AppMenuButton } from "../AppRail";
import { IconBtn, Logo } from "../ui";
import { journalTitle, shortDay } from "./Sidebar";
import { MilestonePlant } from "./EditorMood";
import type { EditorModel } from "./useEditorController";
export function EditorHeading({ c }: { c: EditorModel }) {
  const {
    onBack,
    onDetails,
    onEntry,
    onToday,
    onToggleSidebar,
    sidebarOpen,
    today,
    j,
    writable,
    days,
    setPanel,
    setJump,
    index,
    go,
    right,
    rightPages,
    picker,
    add,
    milestone,
    number,
    of,
    page,
  } = c;
  return (
<>{milestone > 0 && <div role="status" className="journal-milestone-toast"><MilestonePlant />{milestone} days of journaling in a row</div>}
      <div className="journal-mobile-header"><AppMenuButton /><Logo /></div>
      <header className="journal-nav flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-hair pr-2 pl-2 md:flex-nowrap md:pl-3">
        <span className="journal-desktop-menu"><AppMenuButton /></span>
        <span className="contents md:hidden">
          <IconBtn icon="chevron-left" label="Back to the list" onClick={onBack} />
        </span>
        {!sidebarOpen && (
          <span className="contents max-md:hidden">
            <IconBtn icon="sidebar" label="Show the sidebar (Alt B)" onClick={onToggleSidebar} />
          </span>
        )}
        <p className="flex h-8 min-w-0 flex-1 items-center gap-1.5 pl-1 text-[13px] whitespace-nowrap">
          <button type="button" onClick={onDetails} title="Journal details" className="flex h-full min-w-0 items-center truncate text-muted hover:text-ink">
            <span className="truncate">{journalTitle(j)}</span>
          </button>
          <button
            onClick={() => {
              setJump(right ?? today);
              setPanel("Go to date");
            }}
            className="flex h-full shrink-0 items-center font-medium hover:underline"
            aria-label="Go to date"
          >
            {right ? shortDay(right) : "Date"} <ChevronDown size={14} className="ml-1" />
          </button>
        </p>
        <IconBtn icon="chevron-left" label="Previous page" disabled={index <= 0} onClick={() => go(index - 1)} />
        <span
          className="flex h-8 items-center px-1 font-mono text-[12px] whitespace-nowrap text-muted max-lg:hidden"
          aria-label={j.pages ? `Page ${number} of ${j.pages}` : `Page ${number}`}
          title={j.pages ? `Page ${number} of ${j.pages}` : `Page ${number}`}
        >
          {number}
          {of}
        </span>
        <IconBtn icon="chevron-right" label="Next page" disabled={index >= days.length - 1} onClick={() => go(index + 1)} />
        {writable && right !== today && (
          <button className="action journal-today" onClick={onToday}>
            Today
          </button>
        )}
        {rightPages[0] && (
          <button className="h-8 w-8 text-sm" aria-label="Entry options" onClick={() => onEntry(rightPages[0].id)}>
            {page?.starred ? "★ " : ""}•••
          </button>
        )}
        <input
          ref={picker}
          aria-label="Add attachment"
          type="file"
          multiple
          hidden
          accept="image/*,video/*,audio/*,application/pdf,*/*"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void add(files);
          }}
        />
      </header></>
  );
}
