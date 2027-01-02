import { MotionSetting } from "../../../../../prefill-web/src/shared/MotionSetting";
import { useMemo, useState } from "react";
import { ACCENTS, setAccent, setTheme, THEMES, useAccent, useTheme, type AccentMode } from "../theme";
import type { Tasks } from "./store";
import { type Entry, type List, type Prefs } from "./types";
import { sel, link, PrefProps } from "./taskSettingsValues";
import { Section, Row, Switch, Seg } from "./TaskSettingsControls";

export function General({ prefs, setPrefs, lists }: PrefProps & { lists: Entry<List>[] }) {
  return (
    <Section id="general" title="General">
      <Row title="New tasks go to" hint="Outside a list. In a list, new tasks stay in it.">
        <select aria-label="Default list" className={sel} value={lists.some((l) => l.id === prefs.defaultList) ? prefs.defaultList : ""} onChange={(e) => setPrefs({ defaultList: e.target.value })}>
          <option value="">Inbox</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.data.name}
            </option>
          ))}
        </select>
      </Row>
      <Row title="Week starts on">
        <Seg<Prefs["weekStart"]>
          label="Week starts on"
          value={prefs.weekStart}
          onChange={(v) => setPrefs({ weekStart: v })}
          options={[
            [1, "Monday"],
            [0, "Sunday"],
          ]}
        />
      </Row>
      <Row title="Time format">
        <Seg<Prefs["clock"]>
          label="Time format"
          value={prefs.clock}
          onChange={(v) => setPrefs({ clock: v })}
          options={[
            ["auto", "Device"],
            ["12", "12-hour"],
            ["24", "24-hour"],
          ]}
        />
      </Row>
      <Row title="Read dates in quick add" hint="tomorrow, every mon, 9am, 30m, /list and !1 in the title become the task's details.">
        <Switch on={prefs.sentence} label="Read dates in quick add" onChange={(on) => setPrefs({ sentence: on })} />
      </Row>
      <Row title="Show completed tasks" hint="Keep finished tasks visible in lists and boards. The Logbook always keeps everything.">
        <Seg<Prefs["showCompleted"]>
          label="Show completed tasks"
          value={prefs.showCompleted}
          onChange={(v) => setPrefs({ showCompleted: v })}
          options={[
            ["day", "Until end of day"],
            ["week", "This week"],
            ["always", "Always"],
            ["hidden", "Hidden"],
          ]}
        />
      </Row>
    </Section>
  );
}

export function Tags({ store, onRetag }: { store: Tasks; onRetag: (from: string, to: string) => void }) {
  const tags = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of store.tasks) for (const g of t.data.tags) n.set(g, (n.get(g) ?? 0) + 1);
    return [...n].sort((a, b) => a[0].localeCompare(b[0]));
  }, [store.tasks]);
  const [edit, setEdit] = useState<{ tag: string; mode: "rename" | "merge" | "delete"; value: string } | null>(null);
  const clean = (s: string) => s.trim().replace(/^#/, "").replace(/\s+/g, "-").toLowerCase();

  return (
    <Section id="tags" title="Tags">
      <Row title="Show tags on task rows" hint="Off keeps rows short; tags still show in task details.">
        <Switch on={store.prefs.showTags} label="Show tags on task rows" onChange={(on) => store.setPrefs({ showTags: on })} />
      </Row>
      {tags.length === 0 && <Row title="No tags yet" hint="Type #tag in a task's title to tag it." />}
      {tags.map(([tag, n]) => {
        const e = edit?.tag === tag ? edit : null;
        return (
          <Row key={tag} title={`#${tag}`} hint={n === 1 ? "1 task" : `${n} tasks`}>
            {!e && (
              <span className="flex gap-4">
                <button type="button" className={link} onClick={() => setEdit({ tag, mode: "rename", value: tag })}>
                  Rename
                </button>
                {tags.length > 1 && (
                  <button type="button" className={link} onClick={() => setEdit({ tag, mode: "merge", value: "" })}>
                    Merge into…
                  </button>
                )}
                <button type="button" className={link} onClick={() => setEdit({ tag, mode: "delete", value: "" })}>
                  Delete
                </button>
              </span>
            )}
            {e?.mode === "rename" && (
              <form
                className="flex items-center gap-3"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  const to = clean(e.value);
                  if (to && to !== tag) onRetag(tag, to);
                  setEdit(null);
                }}
              >
                <input autoFocus aria-label={`New name for #${tag}`} value={e.value} onChange={(ev) => setEdit({ ...e, value: ev.target.value })} onKeyDown={(ev) => ev.key === "Escape" && setEdit(null)} className="h-8 w-40 border border-ink bg-card px-2 font-mono text-[12.5px]" />
                <button type="submit" className="nbtn">
                  Rename
                </button>
                <button type="button" className={link} onClick={() => setEdit(null)}>
                  Cancel
                </button>
              </form>
            )}
            {e?.mode === "merge" && (
              <span className="flex items-center gap-3">
                <select aria-label={`Merge #${tag} into`} className={sel} value={e.value} onChange={(ev) => setEdit({ ...e, value: ev.target.value })}>
                  <option value="">Pick a tag</option>
                  {tags
                    .filter(([g]) => g !== tag)
                    .map(([g]) => (
                      <option key={g} value={g}>{`#${g}`}</option>
                    ))}
                </select>
                <button type="button" className="nbtn" disabled={!e.value} onClick={() => (onRetag(tag, e.value), setEdit(null))}>
                  Merge
                </button>
                <button type="button" className={link} onClick={() => setEdit(null)}>
                  Cancel
                </button>
              </span>
            )}
            {e?.mode === "delete" && (
              <span className="flex items-center gap-3">
                <span className="font-mono text-[12px]">Take it off {n === 1 ? "1 task" : `${n} tasks`}?</span>
                <button type="button" className="nbtn" onClick={() => (onRetag(tag, ""), setEdit(null))}>
                  Delete tag
                </button>
                <button type="button" className={link} onClick={() => setEdit(null)}>
                  Cancel
                </button>
              </span>
            )}
          </Row>
        );
      })}
    </Section>
  );
}

export function Appearance() {
  const theme = useTheme();
  const accent = useAccent();
  return (
    <Section id="appearance" title="Appearance">
      <MotionSetting />
      <Row title="Theme" hint="On this device. Auto follows the system's light or dark.">
        <Seg label="Theme" value={theme} onChange={setTheme} options={THEMES.map((t) => [t.id, t.label])} />
      </Row>
      <Row title="Accent colour" hint="A restrained colour for active states, selections and progress. Monochrome keeps plain ink everywhere.">
        <Seg label="Accent colour" value={accent} onChange={(a) => setAccent(a as AccentMode)} options={ACCENTS.map((a) => [a.id, a.label])} />
      </Row>
    </Section>
  );
}
