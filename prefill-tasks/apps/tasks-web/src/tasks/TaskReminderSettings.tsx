import { useEffect, useState } from "react";
import { api, errorMessage, type PushDevice } from "../api";
import { timeLabel } from "./dates";
import { currentEndpoint, deviceLabel, disablePush, enablePush, pushState, type PushState } from "./push";
import { formatTestPushNote } from "./pushNote";
import { seg, sel, link, HOURS, snoozeName, ago, PrefProps } from "./taskSettingsValues";
import { Section, Row, Switch, Seg } from "./TaskSettingsControls";

export function Reminders({ prefs, setPrefs, remote }: PrefProps & { remote: boolean }) {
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
