import { type ReactNode } from "react";

import { Icon, type IconName } from "../icons";
import { type SaveState } from "../notes/store";

import { formatBytes } from "../format";

export const LAYOUT_KEY = "prefill-notes-layout";

export const SIDEBAR_KEY = "prefill-notes-sidebar";

export const SIDEBAR_MIN = 240;

export const SIDEBAR_MAX = 520;

export const SIDEBAR_DEFAULT = 272;

export const clampSidebar = (n: number) => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(n)));

export function loadSidebar(): { width: number; open: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(SIDEBAR_KEY) ?? "null");
    return { width: clampSidebar(Number(v?.width) || SIDEBAR_DEFAULT), open: v?.open !== false };
  } catch {
    return { width: SIDEBAR_DEFAULT, open: true };
  }
}

export function StorageBar({ used, limit, segments = 20 }: { used: number; limit: number; segments?: number }) {
  const filled = used <= 0 ? 0 : Math.max(1, Math.round((used / limit) * segments));
  return (
    <div
      role="meter"
      aria-label="Storage used"
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={used}
      aria-valuetext={`${formatBytes(used)} of ${formatBytes(limit)}`}
      className="flex gap-[2px]"
    >
      {Array.from({ length: segments }, (_, i) => (
        <span key={i} className={`h-2 flex-1 ${i < filled ? "bg-ink" : "bg-hair"}`} />
      ))}
    </div>
  );
}

export const SAVE_LABEL: Record<SaveState["kind"], string> = {
  saved: "Saved. Encrypted in this browser.",
  saving: "Saving…",
  waiting: "Rate-limited. Waiting to save…",
  offline: "Offline. Will retry.",
  error: "Couldn't save",
};

export function Cell({
  icon,
  label,
  onClick,
  strong,
}: {
  icon: IconName;
  label: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  strong?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`grid w-9 place-items-center hover:bg-ink hover:text-paper ${strong ? "bg-ink text-paper" : ""}`}
    >
      <Icon name={icon} />
    </button>
  );
}

export function Readout({ icon, label, children, className = "" }: { icon: IconName; label: string; children: ReactNode; className?: string }) {
  return (
    <span title={label} className={`flex items-center gap-1.5 px-2.5 text-muted ${className}`}>
      <Icon name={icon} />
      <span>{children}</span>
    </span>
  );
}
