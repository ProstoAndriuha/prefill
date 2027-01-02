import { taskPanels } from "./taskPanels";
import { taskContent } from "./taskContent";
import { AppMenuButton } from "../AppRail";
import { Logo } from "../ui";
import { Back, Gear, Search } from "./pixels";
import { Settings } from "./Settings";
import { PhoneTabs, PhoneMore } from "./TaskPhoneNavigation";
import { TasksWorkspace } from "./TasksWorkspace";
import type { TasksAppModel } from "./useTasksAppController";

export function TasksAppView({ model: __screenModel }: { model: TasksAppModel }) {
  const {
    account,
    remote,
    store,
    settings,
    setSettings,
    onSettings,
    phone,
    view,
    collapsed,
    setPalette,
    setPlanning,
    setWeekly,
    moreOpen,
    setMoreOpen,
    go,
    lists,
    c,
  } = __screenModel;
  const { openQuick, wide, retagAll, title, body } = taskContent(__screenModel);
  if (settings !== null) {
    return (
      <Settings
        store={store}
        lists={lists}
        account={account ? (section) => account(() => setSettings(null), section) : undefined}
        remote={remote}
        section={settings || undefined}
        onRetag={retagAll}
        onClose={() => setSettings(null)}
      />
    );
  }
  const { sidebar, detail, rail, overlays } = taskPanels(__screenModel, openQuick);
  if (phone && detail) {
    return (
      <div className="app-rail-offset flex h-dvh flex-col bg-paper">
        {rail}
        {detail}
        {overlays}
      </div>
    );
  }

  if (phone) {
    const tab = ["list", "lists", "tag"].includes(view.kind) ? "lists" : view.kind === "today" || view.kind === "upcoming" || view.kind === "calendar" ? view.kind : "more";
    return (
      <div className="app-rail-offset flex h-dvh flex-col bg-paper">
        {rail}
        <header className="task-nav safe-top flex flex-none items-center gap-2 px-4 pb-1 pt-3">
          <AppMenuButton />
          {view.kind === "list" || view.kind === "tag" ? (
            <button type="button" onClick={() => go({ kind: "lists" })} className="-ml-2 flex h-11 items-center gap-1.5 px-2 text-[15px]">
              <Back /> Lists
            </button>
          ) : (
            <span className="task-brand"><Logo /></span>
          )}
          <button type="button" aria-label="Account and settings" onClick={onSettings} className="ml-auto grid size-11 place-items-center">
            <Gear />
          </button>
          <button type="button" aria-label="Search" onClick={() => setPalette(true)} className="-mr-2 grid size-11 place-items-center">
            <Search />
          </button>
        </header>
        <main className="task-content flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-6 pt-1">{body}</main>
        <PhoneTabs tab={tab} moreOpen={moreOpen} go={go} onAdd={openQuick} onMore={() => setMoreOpen(true)} />
        {moreOpen && (
          <PhoneMore
            counts={c}
            onClose={() => setMoreOpen(false)}
            onGo={(v) => {
              setMoreOpen(false);
              go(v);
            }}
            onSettings={() => {
              setMoreOpen(false);
              onSettings();
            }}
            onWeekly={() => {
              setMoreOpen(false);
              setWeekly(true);
            }}
            onPlan={() => {
              setMoreOpen(false);
              setPlanning(true);
            }}
          />
        )}
        {overlays}
      </div>
    );
  }


  return (
<div className="app-rail-offset flex h-dvh bg-paper">
      {rail}
      {!collapsed && <div className={`w-[232px] flex-none lg:w-[264px] ${detail ? "max-[1200px]:hidden" : ""}`}>{sidebar}</div>}
      <TasksWorkspace model={__screenModel} title={title} body={body} wide={wide} openQuick={openQuick} />
      {detail}
      <>{overlays}</>
    </div>
  );
}
