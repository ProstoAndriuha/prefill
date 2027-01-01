import { useEffect, useState } from "react";
import { enablePush, pushState, type PushState } from "./push";

/** Under the reminder choice: what this device needs before a reminder can reach it. */
export function NotifyPrompt() {
  const [state, setState] = useState<PushState | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    pushState().then(setState, () => setState("unsupported"));
  }, []);
  if (state === null || state === "on") return null;
  const text: Record<Exclude<PushState, "on" | "off">, string> = {
    install: "On iPhone and iPad, add prefill tasks to your Home Screen to get reminders there.",
    unsupported: "This browser can't show reminders. They still reach your other devices.",
    denied: "Notifications are blocked for this site in this browser's settings.",
  };
  if (state !== "off") return <p className="mt-1.5 text-[12.5px] text-muted">{text[state]}</p>;
  return (
    <div className="mt-2">
      <button
        type="button"
        className="nbtn h-8 text-[13px]"
        onClick={() =>
          enablePush().then(setState, (e: unknown) =>
            setError(
              e instanceof Error && e.message === "push_off"
                ? "Reminders aren't switched on for this server yet."
                : "Couldn't turn on notifications. Try again.",
            ),
          )
        }
      >
        Turn on notifications here
      </button>
      {error && <p className="mt-1 text-[12.5px] text-muted">{error}</p>}
    </div>
  );
}
