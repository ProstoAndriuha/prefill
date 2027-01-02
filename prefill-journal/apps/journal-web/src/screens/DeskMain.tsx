import type { ReactNode } from "react";
import { usage } from "../journal/look";
import { NEW_JOURNAL } from "../journal/store";
import { Editor } from "./Editor";
import { Calendar } from "./Calendar";
import { JournalForm, type JournalPick } from "./JournalForm";
import { Memories } from "./Memories";
import { Settings } from "./Settings";
import { Empty } from "./DeskStatus";
import type { DeskModel } from "./useDeskController";

export function DeskMain({ c }: { c: DeskModel }) {
  const {
    me, onOpenSecurity, store, view, editing, previous, show, home, openToday, trashed,
    today, openDay, lastSurprise, setLastSurprise, opened, openedDay, setView,
    setShowList, setAction, setSidebar, sidebar, onDesk, newJournal,
  } = c;
  let main: ReactNode;
  if (view.kind === "new" || editing) {
    const back = () => (editing && previous.current.kind !== "home" ? show(previous.current) : home());
    const { pages, prompts, colour } = store.settings;
    const start: JournalPick = editing ? editing.data : { ...NEW_JOURNAL, pages, prompts, colour, name: view.kind === "new" ? view.name : "" };
    main = (
      <JournalForm
        key={editing?.id ?? "new"}
        start={start}
        editing={!!editing}
        used={editing ? usage(editing.id, store.pages).used : 0}
        onCancel={back}
        onSave={(pick) => {
          if (!editing) return openToday(store.createJournal(pick));
          store.editJournal(editing.id, pick);
          back();
        }}
        onDelete={editing ? () => (trashed(editing.id), home()) : undefined}
      />
    );
  } else if (view.kind === "settings") {
    main = <Settings me={me} store={store} onBack={home} onAccount={(section) => onOpenSecurity(section, "settings")} />;
  } else if (view.kind === "calendar") {
    main = (
      <Calendar key={(view.focus ?? "now") + view.journal} initialJournal={view.journal} store={store} today={today} focus={view.focus} onOpen={openDay} />
    );
  } else if (view.kind === "memories") {
    main = (
      <Memories
        store={store}
        today={today}
        onOpen={openDay}
        lastSurprise={lastSurprise}
        onSurprise={(journal, day) => {
          setLastSurprise({ journal, day });
          openDay(journal, day);
        }}
      />
    );
  } else if (opened) {
    main = (
      <Editor
        key={opened.id}
        store={store}
        id={opened.id}
        day={openedDay}
        onDay={(day) => setView({ kind: "page", id: opened.id, day })}
        onBack={() => setShowList(true)}
        onDetails={() => setAction({ kind: "journal", id: opened.id })}
        onEntry={(id) => setAction({ kind: "entry", id })}
        onToday={() => openToday(opened.id)}
        onToggleSidebar={() => setSidebar(true)}
        sidebarOpen={sidebar}
      />
    );
  } else {
    main = onDesk.length === 0 ? <Empty onDaily={() => show({ kind: "new", name: "Daily" })} onOwn={newJournal} /> : null;
  }

  return main;
}
