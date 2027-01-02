import { Loading } from "../ui";
import { type Backend } from "./store";

export { UNDO_MS, DELETE_UNDO_MS, SHOW_DONE, typing, useDay } from "./taskAppConstants";
import { useTasksState } from "./useTasksState";
import { useTaskKeys } from "./useTaskKeys";

export function useTasksAppController({
  backend,
  account,
  settingsAt,
  onUsage,
  remote = true,
  accountInitial,
}: {
  backend: Backend;
  /** The account parts of settings (profile, security, plan); none on sample data. */
  account?: (close: () => void, section?: string) => React.ReactNode;
  /** Open settings at this part straight away (coming back from the payment page). */
  settingsAt?: string;
  onUsage?: (bytes: number) => void;
  remote?: boolean;
  /** The signed-in account initial shown on the app rail's account button. */
  accountInitial?: string;
}) {

  const state = useTasksState({ backend, account, settingsAt, onUsage, remote, accountInitial });
  useTaskKeys(state);
  const {
    store, prefs, reminderError, setReminderError, settings,
    setSettings, onSettings, phone, day, view,
    quick, setQuick, selected, setSelected, lastDone,
    collapsed, setCollapsed, open, setOpen, detailFocus,
    setDetailFocus, picker, setPicker, extra, setExtra,
    deleted, palette, setPalette, help, setHelp,
    planning, setPlanning, weekly, setWeekly, focusId,
    setFocusId, moreOpen, setMoreOpen, go, lists,
    listName, c, tags, toggle, removeTask,
    restore, duplicate, showDone, ctx, todayView,
    current, columns, listView, logList, setLogList,
    setLogDays, upcomingView, logbookView, defaults,
  } = state;


  if (store.status === "loading") return <Loading label="Opening your tasks" />;
  if (store.status === "error") {
    return (
      <main className="grid min-h-dvh place-items-center px-4 text-center text-[14.5px]">
        <div>
          <p>{store.error ?? "Couldn't load your tasks."}</p>
          <button type="button" onClick={store.retry} className="mt-3 font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            Try again
          </button>
        </div>
      </main>
    );
  }

    return {
    __model: true as const,
    backend,
    account,
    accountInitial,
    remote,
    store,
    prefs,
    reminderError,
    setReminderError,
    settings,
    setSettings,
    onSettings,
    phone,
    day,
    view,
    quick,
    setQuick,
    selected,
    setSelected,
    lastDone,
    collapsed,
    setCollapsed,
    open,
    setOpen,
    detailFocus,
    setDetailFocus,
    picker,
    setPicker,
    extra,
    setExtra,
    deleted,
    palette,
    setPalette,
    help,
    setHelp,
    planning,
    setPlanning,
    weekly,
    setWeekly,
    focusId,
    setFocusId,
    moreOpen,
    setMoreOpen,
    go,
    lists,
    listName,
    c,
    tags,
    toggle,
    removeTask,
    restore,
    duplicate,
    showDone,
    ctx,
    todayView,
    current,
    columns,
    listView,
    logList,
    setLogList,
    setLogDays,
    upcomingView,
    logbookView,
    defaults,
  };
}

export type TasksAppModel = Extract<ReturnType<typeof useTasksAppController>, { __model: true }>;
