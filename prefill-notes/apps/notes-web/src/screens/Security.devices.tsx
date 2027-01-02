import { useState } from "react";
import { useEffect } from "react";
import { api, errorMessage, type DeviceSession } from "../api";
import { Button, Card, FormError } from "../ui";

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

/** Every browser signed in to this account, with a way to sign each one out. */
export function Devices({ onSignedOut }: { onSignedOut: () => void }) {
  const [list, setList] = useState<DeviceSession[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.sessions().then(setList, (e) => setError(errorMessage(e)));
  useEffect(() => void load(), []);

  async function run(key: string, fn: () => Promise<unknown>, own = false) {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await fn();
      if (own) return onSignedOut();
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(null);
  }

  const [showAll, setShowAll] = useState(false);
  const others = list?.filter((s) => !s.current).length ?? 0;
  const sorted = list ? [...list].sort((a, b) => Number(b.current) - Number(a.current) || new Date(b.last_seen_at).getTime() - new Date(a.last_seen_at).getTime()) : [];
  const visible = showAll ? sorted : sorted.slice(0, 3);
  const hidden = sorted.length - visible.length;
  return (
    <Card>
      <div className="flex flex-col gap-4 p-6">
        <h2 id="devices" className="scroll-mt-6 text-[17px] font-semibold">Signed-in devices</h2>
        <p className="text-[13.5px] leading-[1.55] text-muted">Where you are logged in. Signing a device out ends its session; it needs your password to get back in.</p>
        {others > 0 && (
          <Button type="button" variant="plain" busy={busy === "others"} onClick={() => run("others", api.revokeOtherSessions)}>
            Sign out all other devices
          </Button>
        )}
        {list === null && !error && <p className="text-[13.5px] text-muted">Loading…</p>}
        <ul className="flex flex-col gap-2">
          {visible.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-4 border border-hair p-3">
              <span>
                <span className="block text-[14px] font-medium">
                  {s.device}
                  {s.current && <span className="ml-2 font-mono text-[11px] text-muted">this device</span>}
                </span>
                <span className="block font-mono text-[12px] text-muted">Active {ago(s.last_seen_at)} · signed in {new Date(s.created_at).toLocaleDateString()}</span>
              </span>
              <Button type="button" variant="plain" busy={busy === s.id} onClick={() => run(s.id, () => api.revokeSession(s.id), s.current)}>
                {s.current ? "Log out" : "Sign out"}
              </Button>
            </li>
          ))}
        </ul>
        {hidden > 0 && (
          <button type="button" onClick={() => setShowAll(true)} className="self-start font-mono text-[12px] text-muted underline underline-offset-4 hover:text-ink">
            Show {hidden} more {hidden === 1 ? "session" : "sessions"}
          </button>
        )}
        {showAll && sorted.length > 3 && (
          <button type="button" onClick={() => setShowAll(false)} className="self-start font-mono text-[12px] text-muted underline underline-offset-4 hover:text-ink">
            Show fewer
          </button>
        )}
        <div aria-live="polite">{error && <FormError>{error}</FormError>}</div>
      </div>
    </Card>
  );
}
