import { useEffect, useState, type ReactNode } from "react";
import { usePortalDiscovery } from "./usePortalDiscovery";
import "./portal.css";

export type Props = {
  threadId: string;
  visible?: boolean;
  revision?: string | null;
  discovery?: ReturnType<typeof usePortalDiscovery>;
  initialPort?: number;
  initialPath?: string;
  startup?: string | null;
  onHealth?: (running: boolean) => void;
  onStart?: (prompt: string) => void;
  onTerminal?: () => void;
  onSource?: (path: string, line?: number) => void;
  onTitle?: (title: string) => void;
  onVisualComment: (prompt: string) => void;
};

export type Log = { id: number; kind: "console" | "network"; level: string; message: string };

export type ElementContext = { id: number; selector: string; tag: string; role: string; label: string; text: string; path: string; viewport: string; styles: string; source: string | null; line?: number };

export type Action = "change" | "styles" | "source" | "explain" | "bug";

export type Drawer = "console" | "network" | "logs" | "compare";

export type Device = "fit" | "desktop" | "tablet" | "mobile";

export type IconName = "back" | "forward" | "reload" | "globe" | "device" | "inspect" | "tools" | "more" | "external" | "expand" | "terminal" | "close" | "chevron" | "scan" | "rotate" | "send" | "minus" | "plus" | "check";

export const icons: Record<IconName, ReactNode> = {
  back: <><path d="m10 5-6 6 6 6"/><path d="M4 11h14"/></>,
  forward: <><path d="m12 5 6 6-6 6"/><path d="M18 11H4"/></>,
  reload: <><path d="M18 8a7 7 0 1 0 1 5"/><path d="M18 3v5h-5"/></>,
  globe: <><circle cx="11" cy="11" r="8"/><path d="M3 11h16M11 3c4 4 4 12 0 16-4-4-4-12 0-16Z"/></>,
  device: <><rect x="2.5" y="4" width="13" height="11" rx="2"/><path d="M6 18h7M9 15v3"/><rect x="15" y="9" width="5" height="10" rx="1"/></>,
  inspect: <><path d="M4 8V4h4m6 0h4v4m0 6v4h-4M8 18H4v-4"/><path d="m9 8 6 5-3 1-1 3Z"/></>,
  tools: <><rect x="2.5" y="4" width="17" height="14" rx="2"/><path d="m6 9 3 3-3 3m6 0h4"/></>,
  more: <><circle cx="5" cy="11" r="1"/><circle cx="11" cy="11" r="1"/><circle cx="17" cy="11" r="1"/></>,
  external: <><path d="M12 4h6v6m0-6-9 9"/><path d="M10 5H5a1 1 0 0 0-1 1v12h12a1 1 0 0 0 1-1v-5"/></>,
  expand: <path d="M8 3H3v5m11-5h5v5m0 6v5h-5M3 14v5h5"/>,
  terminal: <><path d="m4 6 5 5-5 5m8 0h6"/></>,
  close: <path d="m5 5 12 12M17 5 5 17"/>,
  chevron: <path d="m6 9 5 5 5-5"/>,
  scan: <><path d="M3 8V3h5m6 0h5v5m0 6v5h-5M8 19H3v-5"/><circle cx="11" cy="11" r="3"/></>,
  rotate: <><path d="M5 8a7 7 0 1 1 1 9"/><path d="M3 3v5h5"/></>,
  send: <><path d="m3 10 16-7-7 16-2-7Z"/><path d="m10 12 9-9"/></>,
  minus: <path d="M4 11h14"/>, plus: <path d="M4 11h14m-7-7v14"/>, check: <path d="m4 11 5 5 9-10"/>,
};

export function Icon({ name }: { name: IconName }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;
}

export function Tool({ icon, label, onClick, active, disabled }: { icon: IconName; label: string; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return <button type="button" className={"cp-tool" + (active ? " is-active" : "")} title={label} aria-label={label} aria-pressed={active === undefined ? undefined : active} disabled={disabled} onClick={onClick}><Icon name={icon}/></button>;
}

export function SizeInput({ label, value, min, onCommit }: {label:string; value:number; min:number; onCommit:(n:number)=>void}) {
  const [draft,setDraft] = useState(String(Math.round(value)));
  useEffect(() => { setDraft(String(Math.round(value))); }, [value]);
  function commit() {
    const parsed = Number(draft);
    const next = draft && Number.isFinite(parsed) ? Math.max(min,Math.min(3000,Math.round(parsed))) : Math.round(value);
    setDraft(String(next)); onCommit(next);
  }
  return <label>{label} <input type="number" min={min} max={3000} value={draft} onChange={e => setDraft(e.target.value)}
    onBlur={commit} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}/></label>;
}

export function remembered(thread: string): number | null {
  try { const value = Number(localStorage.getItem("code-preview-port:" + thread)); return value >= 1024 ? value : null; } catch { return null; }
}

export function compareImages(before: string, after: string): Promise<number> {
  return Promise.all([before, after].map(src => new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = src;
  }))).then(([a, b]) => {
    if (a.width !== b.width || a.height !== b.height) throw Error("Viewport changed");
    const canvas = document.createElement("canvas");
    canvas.width = 320; canvas.height = 200;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Image comparison unavailable");
    ctx.drawImage(a, 0, 0, 320, 200);
    const first = ctx.getImageData(0, 0, 320, 200).data;
    ctx.clearRect(0, 0, 320, 200); ctx.drawImage(b, 0, 0, 320, 200);
    const second = ctx.getImageData(0, 0, 320, 200).data;
    let changed = 0;
    for (let i = 0; i < first.length; i += 4) {
      if (Math.max(...[0, 1, 2, 3].map(c => Math.abs(first[i+c] - second[i+c]))) > 24) changed++;
    }
    return Math.round(changed / (320 * 200) * 1000) / 10;
  });
}
