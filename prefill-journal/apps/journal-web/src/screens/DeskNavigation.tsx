import { adoptJournalMotion } from "../../../../../prefill-web/src/shared/motion";
import { useEffect, useRef } from "react";
import { Icon } from "../icons";
import { useJournals } from "../journal/store";


export /**
 * The settings that act on the whole app: text size as an attribute on the page, the
 * page hidden while the window is in the background, and locking after a while without use
 * (unsaved changes are saved first, then the keys leave memory).
 */
function useSettingsEffects(store: ReturnType<typeof useJournals>, onLock: () => void) {
  const { textSize, hideOnBlur, lockAfter } = store.settings;
  const legacyMotion = "motion" in store.settings ? store.settings.motion : undefined;
  useEffect(() => adoptJournalMotion(legacyMotion), [legacyMotion]);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.text = textSize;
  }, [textSize]);

  useEffect(() => {
    if (!hideOnBlur) return;
    const hide = () => document.body.classList.add("hidden-page");
    const show = () => document.body.classList.remove("hidden-page");
    addEventListener("blur", hide);
    addEventListener("focus", show);
    return () => {
      removeEventListener("blur", hide);
      removeEventListener("focus", show);
      show();
    };
  }, [hideOnBlur]);

  const flush = useRef(store.flushAll);
  flush.current = store.flushAll;
  const lock = useRef(onLock);
  lock.current = onLock;
  useEffect(() => {
    if (!lockAfter) return;
    let last = Date.now();
    const seen = () => (last = Date.now());
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) addEventListener(e, seen, { passive: true });
    const timer = setInterval(() => {
      if (Date.now() - last < lockAfter * 60_000) return;
      clearInterval(timer);
      void flush.current().finally(() => lock.current());
    }, 15_000);
    return () => {
      clearInterval(timer);
      for (const e of events) removeEventListener(e, seen);
    };
  }, [lockAfter]);
}

export /** The phone's bottom navigation outside the editor: Today, Calendar, Memories and Search. */
function JournalTabs({
  active,
  onToday,
  onCalendar,
  onMemories,
  onSearch,
}: {
  active: string;
  onToday: () => void;
  onCalendar: () => void;
  onMemories: () => void;
  onSearch: () => void;
}) {
  const tabs = [
    { id: "today", label: "Today", icon: "file", run: onToday },
    { id: "calendar", label: "Calendar", icon: "grid", run: onCalendar },
    { id: "memories", label: "Memories", icon: "pin", run: onMemories },
    { id: "search", label: "Search", icon: "search", run: onSearch },
  ] as const;
  return (
    <nav aria-label="Journal sections" className="journal-bottom-nav">
      {tabs.map((t) => (
        <button key={t.id} type="button" aria-current={active === t.id ? "page" : undefined} onClick={t.run}>
          <Icon name={t.icon} />
          {t.label}
        </button>
      ))}
    </nav>
  );
}
