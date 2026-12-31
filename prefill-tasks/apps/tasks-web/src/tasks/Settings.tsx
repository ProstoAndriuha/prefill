import { MotionSetting } from "../../../../../prefill-web/src/shared/MotionSetting";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, errorMessage, type PushDevice } from "../api";
import { usePhone } from "../device";
import { ACCENTS, setAccent, setTheme, THEMES, useAccent, useTheme, type AccentMode } from "../theme";
import { safeName, saveAll, savedNote, unique } from "../download";
import { shortDate, timeLabel, dayKey } from "./dates";
import { Back } from "./pixels";
import { currentEndpoint, deviceLabel, disablePush, enablePush, pushState, type PushState } from "./push";
import { ShortcutGrid } from "./Shortcuts";
import type { Tasks } from "./store";
import { normalize, type Entry, type List, type Prefs, type Task } from "./types";

const NAV: [group: string, items: [id: string, label: string][]][] = [
  [
    "Account",
    [
      ["profile", "Profile"],
      ["security", "Security & keys"],
      ["plan", "Plan & billing"],
    ],
  ],
  [
    "App",
    [
      ["reminders", "Reminders & devices"],
      ["general", "General"],
      ["tags", "Tags"],
      ["appearance", "Appearance"],
      ["shortcuts", "Keyboard shortcuts"],
      ["data", "Import & export"],
    ],
  ],
];

const seg =
  "flex flex-wrap border border-ink [&>button]:h-[30px] [&>button]:border-r [&>button]:border-ink [&>button]:bg-card [&>button]:px-3 [&>button]:font-mono [&>button]:text-[12px] [&>button:last-child]:border-r-0 [&>button[aria-pressed=true]]:bg-ink [&>button[aria-pressed=true]]:text-paper [&>button:disabled]:cursor-not-allowed [&>button:disabled]:text-off [&>button:disabled]:opacity-45 max-md:[&>button]:h-10";
const sel = "h-8 border border-ink bg-card px-2 font-mono text-[12.5px] max-md:h-10";
const link = "font-mono text-[12px] underline underline-offset-4";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-6 border border-ink bg-card">
      <h2 id={`${id}-h`} className="border-b border-hair px-[18px] py-3.5 text-[15px] font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-row px-[18px] py-3.5 last:border-b-0">
      <div className="min-w-0 flex-[1_1_260px]">
        <b className="block text-[14px] font-medium">{title}</b>
        {hint && <span className="mt-[3px] block font-mono text-[12px] text-muted">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="relative h-[22px] w-10 flex-none border border-ink bg-card p-0 after:absolute after:left-[3px] after:top-[3px] after:size-3.5 after:bg-ink aria-checked:bg-ink aria-checked:after:left-[21px] aria-checked:after:bg-paper disabled:opacity-50"
    />
  );
}

function Seg<T>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className={seg}>
      {options.map(([v, text]) => (
        <button key={text} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);
const snoozeName = (m: number) => (m === 1440 ? "Tomorrow" : m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} min`);

const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  return shortDate(dayKey(new Date(ms)));
};

export type SettingsProps = {
  store: Tasks;
  lists: Entry<List>[];
  /** The account part to render (profile, security, plan), or nothing when there is no account (preview). */
  account?: (section: string) => ReactNode;
  /** False on sample data: no server to send reminders from. */
  remote: boolean;
  /** Open at this part. */
  section?: string;
  onRetag: (from: string, to: string) => void;
  onClose: () => void;
};

/** Settings, one part at a time: a menu on the left, or a section picker on phones. Esc goes back. */
export function Settings({ store, lists, account, remote, section, onRetag, onClose }: SettingsProps) {
  const phone = usePhone();
  const [active, setActive] = useState(section || (account ? "profile" : "reminders"));
  const { prefs, setPrefs } = store;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) onClose();
      if ((e.ctrlKey || e.metaKey) && e.key === ",") (e.preventDefault(), onClose());
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const nav = NAV.map(([group, items]) => (
    <div key={group} className="contents">
      <div className="px-3 pb-1 pt-4 font-mono text-[11.5px] text-muted">{group}</div>
      {items.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-current={active === id ? "true" : undefined}
          onClick={() => setActive(id)}
          className="flex h-8 flex-none items-center whitespace-nowrap px-3 text-left text-[13.5px] hover:bg-[color-mix(in_srgb,var(--color-ink)_6%,transparent)] aria-[current]:bg-[color-mix(in_srgb,var(--color-ink)_10%,transparent)] aria-[current]:font-medium"
        >
          {label}
        </button>
      ))}
    </div>
  ));

  const accountFallback = (
    <div className="border border-hair px-[18px] py-4 text-[14px] text-muted">
      Account settings need a signed-in account.
    </div>
  );
  let content: ReactNode;
  if (active === "profile" || active === "security" || active === "plan") content = account ? account(active) : accountFallback;
  else if (active === "reminders") content = <Reminders prefs={prefs} setPrefs={setPrefs} remote={remote} />;
  else if (active === "general") content = <General prefs={prefs} setPrefs={setPrefs} lists={lists} />;
  else if (active === "tags") content = <Tags store={store} onRetag={onRetag} />;
  else if (active === "appearance") content = <Appearance />;
  else if (active === "shortcuts")
    content = (
      <Section id="shortcuts" title="Keyboard shortcuts">
        <ShortcutGrid />
      </Section>
    );
  else content = <ImportExport store={store} lists={lists} />;

  return (
    <div className="enter-fade flex h-dvh bg-paper text-ink max-md:flex-col">
      {phone ? (
        <header className="safe-top flex-none border-b border-hair">
          <div className="flex h-12 items-center gap-2 px-2">
            <button type="button" onClick={onClose} aria-label="Back to tasks" className="grid size-11 place-items-center">
              <Back />
            </button>
            <h1 className="text-[17px] font-semibold">Settings</h1>
          </div>
          <div className="px-4 pb-3">
            <select
              aria-label="Settings section"
              value={active}
              onChange={(e) => setActive(e.target.value)}
              className="h-10 w-full border border-ink bg-card px-2 font-mono text-[13px] text-ink"
            >
              {NAV.map(([group, items]) => (
                <optgroup key={group} label={group}>
                  {items.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        </header>
      ) : (
        <aside className="flex w-[264px] flex-none flex-col overflow-y-auto border-r border-hair bg-[color-mix(in_srgb,var(--color-ink)_3%,var(--color-paper))] px-2 pb-6">
          <div className="-mx-2 flex h-10 items-center gap-2 border-b border-hair pl-3.5 pr-3.5">
            <button type="button" onClick={onClose} className="flex h-8 items-center gap-2 px-1 text-[13px]">
              <Back /> Back to tasks
            </button>
            <span className="kbd ml-auto">Esc</span>
          </div>
          <nav aria-label="Settings" className="flex flex-col">
            {nav}
          </nav>
        </aside>
      )}
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[760px] flex-col gap-7 px-10 pb-16 pt-10 max-md:px-4 max-md:pt-5 max-md:pb-[max(4rem,env(safe-area-inset-bottom))]">
          {!phone && <h1 className="text-[26px] font-semibold tracking-tight">Settings</h1>}
          {content}
        </div>
      </main>
    </div>
  );
}

type PrefProps = { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void };

import { formatTestPushNote } from "./pushNote";

function Reminders({ prefs, setPrefs, remote }: PrefProps & { remote: boolean }) {
  const [devices, setDevices] = useState<PushDevice[] | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [state, setState] = useState<PushState | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    if (!remote) return setDevices([]);
    api.pushDevices().then(setDevices, () => setDevices([]));
    currentEndpoint().then(setHere, () => setHere(null));
    pushState().then(setState, () => setState("unsupported"));
  };
  useEffect(load, [remote]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setNote(null);
    try {
      await f();
    } catch (e) {
      setNote(errorMessage(e));
    }
    setBusy(false);
    load();
  };

  const turnOn = () =>
    run(async () => {
      const s = await enablePush();
      if (s === "denied") setNote("This browser blocked notifications. Allow them in the browser's site settings, then try again.");
    });
  const test = () =>
    run(async () => {
      const result = await api.testPush();
      setNote(formatTestPushNote(result));
    });
  const remove = (d: PushDevice) => run(() => (d.endpoint === here ? disablePush() : api.removePushDevice(d.id)));

  const addHint: Record<PushState, string> = {
    on: "This browser gets reminders.",
    off: "Your browser will ask to allow notifications.",
    denied: "Notifications are blocked for this site in the browser's settings.",
    install: "On iPhone and iPad, add prefill tasks to your Home Screen first.",
    unsupported: "This browser can't show reminders.",
  };

  const snooze = prefs.snooze;
  const toggleSnooze = (m: number) => {
    const next = snooze.includes(m) ? snooze.filter((x) => x !== m) : [...snooze, m].sort((a, b) => a - b);
    setPrefs({ snooze: next });
  };

  return (
    <>
      <div id="reminders" className="scroll-mt-6">
        <h2 className="text-[20px] font-semibold tracking-tight">Reminders &amp; devices</h2>
        <p className="mt-2 font-mono text-[13px] text-muted">Reminders go out as web push. Our server stores when to send and to which device, never what the task says.</p>
      </div>
      <Section id="devices" title="Devices that get reminders">
        {!remote && <Row title="No devices here" hint="Reminders need a signed-in account." />}
        {devices?.map((d) => (
          <Row
            key={d.id}
            title={d.label || "A browser"}
            hint={[d.endpoint === here ? "This browser" : null, d.paused ? "Paused" : null, d.last_sent_at ? `Last reminder ${ago(d.last_sent_at)}` : `Added ${ago(d.created_at)}`].filter(Boolean).join(" · ")}
          >
            <Switch on={!d.paused} label={`Reminders on ${d.label || "this device"}`} disabled={busy} onChange={(on) => run(() => api.pausePushDevice(d.id, !on))} />
            <button type="button" disabled={busy} onClick={() => remove(d)} className={link}>
              Remove
            </button>
          </Row>
        ))}
        {remote && (
          <Row title={state === "on" ? `${deviceLabel()} is on` : "Add this browser"} hint={note ?? (state ? addHint[state] : " ")}>
            {state !== "on" && (
              <button type="button" className="nbtn" disabled={busy || state === "unsupported" || state === "install" || state === "denied"} onClick={turnOn}>
                Turn on here
              </button>
            )}
            <button type="button" className="nbtn" disabled={busy || !devices?.some((d) => !d.paused)} onClick={test}>
              Send a test
            </button>
          </Row>
        )}
      </Section>
      <Section id="reminder-defaults" title="Defaults">
        <Row title="Remind me for tasks with a time" hint="Applies to new tasks only.">
          <Seg
            label="Default reminder"
            value={prefs.remindDefault}
            onChange={(v) => setPrefs({ remindDefault: v })}
            options={[
              [null, "Off"],
              [0, "At time"],
              [10, "10 min"],
              [30, "30 min"],
            ]}
          />
        </Row>
        <Row title="Time for date-only tasks" hint="When a task has a day but no time.">
          <select aria-label="Time for date-only tasks" className={sel} value={prefs.dateOnlyTime ?? ""} onChange={(e) => setPrefs({ dateOnlyTime: e.target.value || null })}>
            {["07:00", "08:00", "09:00", "10:00", "12:00", "18:00"].map((t) => (
              <option key={t} value={t}>
                {timeLabel(t)}
              </option>
            ))}
            <option value="">No reminder</option>
          </select>
        </Row>
        <Row title="Snooze options" hint="Shown as buttons on the notification. Up to two.">
          <div role="group" aria-label="Snooze" className={seg}>
            {[10, 60, 1440].map((m) => (
              <button key={m} type="button" aria-pressed={snooze.includes(m)} disabled={!snooze.includes(m) && snooze.length >= 2} onClick={() => toggleSnooze(m)}>
                {snoozeName(m)}
              </button>
            ))}
          </div>
        </Row>
        <Row title="Quiet hours" hint="Reminders wait until they end.">
          <Switch on={prefs.quiet.on} label="Quiet hours" onChange={(on) => setPrefs({ quiet: { ...prefs.quiet, on } })} />
          <span className="flex items-center gap-2 font-mono text-[12.5px]">
            <select aria-label="Quiet from" className={sel} disabled={!prefs.quiet.on} value={prefs.quiet.from} onChange={(e) => setPrefs({ quiet: { ...prefs.quiet, from: e.target.value } })}>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {timeLabel(h)}
                </option>
              ))}
            </select>
            to
            <select aria-label="Quiet until" className={sel} disabled={!prefs.quiet.on} value={prefs.quiet.to} onChange={(e) => setPrefs({ quiet: { ...prefs.quiet, to: e.target.value } })}>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {timeLabel(h)}
                </option>
              ))}
            </select>
          </span>
        </Row>
      </Section>
    </>
  );
}

function General({ prefs, setPrefs, lists }: PrefProps & { lists: Entry<List>[] }) {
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

function Tags({ store, onRetag }: { store: Tasks; onRetag: (from: string, to: string) => void }) {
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

function Appearance() {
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

/** What an export file holds. Readable by people, and not encrypted. */
type ExportFile = { app: "prefill-tasks"; version: 1; exported: string; lists: (List & { id: string })[]; tasks: Task[] };

function ImportExport({ store, lists }: { store: Tasks; lists: Entry<List>[] }) {
  const [note, setNote] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const download = () => {
    const data: ExportFile = {
      app: "prefill-tasks",
      version: 1,
      exported: new Date().toISOString(),
      lists: lists.map((l) => ({ ...l.data, id: l.id })),
      tasks: store.tasks.map((t) => t.data),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `prefill-tasks-${dayKey()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNote(`Exported ${store.tasks.length === 1 ? "1 task" : `${store.tasks.length} tasks`}.`);
  };

  const [files, setFiles] = useState<{ busy: boolean; note?: string }>({ busy: false });
  const attached = store.tasks.flatMap((t) => t.data.files.map((f) => ({ ...f, task: t.data.title })));
  const downloadFiles = async () => {
    const from = store.files;
    if (!from) return;
    const taken = new Set<string>();
    const items = attached.map((f) => ({
      name: unique(`${safeName(f.task, "Task")}/${safeName(f.name)}`, taken),
      date: new Date(f.added),
      size: f.size,
      load: () => from.bytes(f.id),
    }));
    setFiles({ busy: true, note: "Getting ready…" });
    try {
      const out = await saveAll(items, "prefill Tasks files", (done, total) => setFiles({ busy: true, note: `Downloading file ${Math.min(done + 1, total)} of ${total}. Keep this tab open.` }));
      setFiles({ busy: false, note: savedNote(out) });
    } catch {
      setFiles({ busy: false, note: "Couldn't write the files. Check the space on your disk and try again." });
    }
  };

  const upload = async (f: File) => {
    setNote(null);
    try {
      if (f.size > 20 * 1024 * 1024) throw new Error("too big");
      const raw = JSON.parse(await f.text()) as Partial<ExportFile>;
      if (raw.app !== "prefill-tasks" || !Array.isArray(raw.tasks) || !Array.isArray(raw.lists)) throw new Error("not ours");
      const listIds: string[] = [];
      const ls: List[] = [];
      for (const l of raw.lists) {
        const n = normalize(l);
        if (n?.type === "list" && typeof l.id === "string") (ls.push(n), listIds.push(l.id));
      }
      const ts = raw.tasks.map(normalize).filter((t): t is Task => t?.type === "task");
      const n = store.importAll({ lists: ls, listIds, tasks: ts });
      setNote(`Added ${n === 1 ? "1 task" : `${n} tasks`}. They sync in the background.`);
    } catch {
      setNote("That file isn't a prefill tasks export.");
    }
  };

  return (
    <Section id="data" title="Import & export">
      <Row title="Export everything" hint="A JSON file with every task and list. It is not encrypted, so keep it somewhere safe.">
        <button type="button" className="nbtn" onClick={download}>
          Export
        </button>
      </Row>
      {store.files && attached.length > 0 && (
        <Row title="Download all files" hint={files.note || "Every attached file, in a folder per task or as zips. Decrypted on this device."}>
          <button type="button" className="nbtn" disabled={files.busy} onClick={() => void downloadFiles()}>
            {files.busy ? "Downloading…" : "Download"}
          </button>
        </Row>
      )}
      <Row title="Import" hint={note ?? "From a prefill tasks export. Adds to what's here; nothing is replaced."}>
        <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => (e.target.files?.[0] && void upload(e.target.files[0]), (e.target.value = ""))} />
        <button type="button" className="nbtn" onClick={() => file.current?.click()}>
          Choose a file
        </button>
      </Row>
    </Section>
  );
}
