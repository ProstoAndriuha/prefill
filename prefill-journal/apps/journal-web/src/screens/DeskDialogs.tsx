import { Actions } from "./Actions";
import { Search } from "./Search";
import { StatusBar } from "./DeskStatus";
import { JournalTabs } from "./DeskNavigation";
import type { DeskModel } from "./useDeskController";
export function DeskDialogs({ c }: { c: DeskModel }) {
  const {
    me,
    onLogout,
    onOpenSecurity,
    store,
    phone,
    theme,
    view,
    showList,
    searching,
    setSearching,
    action,
    setAction,
    undo,
    setUndo,
    notice,
    setNotice,
    filter,
    details,
    browse,
    search,
    trashed,
    today,
    show,
    openDay,
    openToday,
    goToday,
    editing,
    place,
    home,
    words,
    written,
  } = c;
  return (
<><StatusBar
        me={me}
        save={store.save}
        words={phone && showList ? null : words}
        days={written}
        theme={theme}
        onPlan={() => onOpenSecurity("plan")}
        onRecovery={() => onOpenSecurity("recovery")}
        onLogout={onLogout}
      />
      {phone && view.kind !== "settings" && view.kind !== "new" && !editing && (showList || view.kind !== "page") && (
        <JournalTabs
          active={showList ? "" : view.kind === "memories" ? "memories" : view.kind === "calendar" ? "calendar" : place === "today" ? "today" : ""}
          onToday={goToday}
          onCalendar={() => show({ kind: "calendar" })}
          onMemories={() => show({ kind: "memories" })}
          onSearch={() => search("Recent")}
        />
      )}

      {action && (
        <Actions
          key={action.id}
          action={action}
          store={store}
          close={() => setAction(null)}
          open={openDay}
          browse={browse}
          details={details}
          home={home}
          today={openToday}
          trashed={trashed}
        />
      )}
      {undo && store.trash.some((item) => item.id === undo) && (
        <div role="status" className="fixed bottom-14 left-1/2 z-40 flex w-max max-w-[90vw] -translate-x-1/2 gap-4 bg-ink px-4 py-3 text-sm text-paper">
          {notice || "Moved to Trash"}
          {!notice && (
            <button
              className="underline"
              onClick={() => {
                const err = store.restore(undo);
                if (err) setNotice(err);
                else setUndo("");
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
      {searching && (
        <Search
          initial={filter}
          store={store}
          today={today}
          onClose={() => setSearching(false)}
          onOpen={openDay}
          onGoto={(day) => show({ kind: "calendar", focus: day })}
        />
      )}</>
  );
}
