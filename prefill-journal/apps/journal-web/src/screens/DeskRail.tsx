import { DeskMain } from "./DeskMain";
import { AppMenuButton } from "../AppRail";
import { AppRail } from "../AppRail";
import { IconBtn, Logo } from "../ui";
import { Sidebar } from "./Sidebar";
import type { DeskModel } from "./useDeskController";
export function DeskRail({ c }: { c: DeskModel }) {
  const {
    me,
    onOpenSecurity,
    store,
    phone,
    view,
    showList,
    setShowList,
    sidebar,
    setSidebar,
    setAction,
    browse,
    search,
    today,
    show,
    openDay,
    openJournal,
    newJournal,
    goToday,
    opened,
    openedDay,
    place,
    bare,
  } = c;
  return (
<><AppRail
        current="journal"
        onSearch={() => search("Recent")}
        onSettings={() => show({ kind: "settings" })}
        onAccount={() => onOpenSecurity()}
        accountInitial={me.user.email[0]}
        accountLabel={me.user.email}
      />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div
          className={`sidebar-shell flex min-h-0 flex-col overflow-hidden max-md:flex-1 md:shrink-0 md:border-r md:border-hair ${sidebar ? "md:w-[260px]" : "md:w-0 md:border-r-0"} ${showList ? "" : "max-md:hidden"}`}
        >
          <div data-open={sidebar || phone} className="sidebar-slide flex min-h-0 flex-1 flex-col md:w-[260px] md:shrink-0">
            <Sidebar
              store={store}
              today={today}
              place={place}
              activeJournal={opened?.id}
              activeDay={openedDay}
              onToday={goToday}
              onCalendar={() => show({ kind: "calendar" })}
              onMemories={() => show({ kind: "memories" })}
              onSearch={search}
              onTrash={() => setAction({ kind: "trash", id: "" })}
              onBrowse={browse}
              onSettings={() => show({ kind: "settings" })}
              onNew={newJournal}
              onOpenJournal={openJournal}
              onOpenDay={openDay}
              onDetails={(id) => setAction({ kind: "journal", id })}
              onCollapse={() => setSidebar(false)}
            />
          </div>
        </div>
        <main className={`flex min-h-0 min-w-0 flex-1 flex-col ${showList ? "max-md:hidden" : ""}`}>
          {bare && (
            <div className={`flex h-12 shrink-0 items-center border-b border-hair px-2 ${sidebar ? "md:hidden" : ""}`}>
              <span className="contents md:hidden">
                <AppMenuButton />
                <Logo />
                <IconBtn icon="chevron-left" label="Back to the list" onClick={() => setShowList(true)} />
              </span>
              <span className="contents max-md:hidden">
                <IconBtn icon="sidebar" label="Show the sidebar (Alt B)" onClick={() => setSidebar(true)} />
              </span>
            </div>
          )}
          {view.kind === "page" ? <DeskMain c={c} /> : view.kind === "settings" ? <div className="flex min-h-0 flex-1 flex-col"><DeskMain c={c} /></div> : <div className="flex min-h-0 flex-1 flex-col overflow-y-auto"><DeskMain c={c} /></div>}
        </main>
      </div></>
  );
}
