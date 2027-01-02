import { lazy, type ReactNode, type Ref } from "react";
import type { usePortalDiscovery } from "./usePortalDiscovery";
import { type Destination, type Tool } from "./WorkspaceLauncher";
import "./workspace.css";

export const Files = lazy(async () => ({ default: (await import("./FilesPanel")).FilesPanel }));

export const Terminal = lazy(async () => ({ default: (await import("./TerminalPanel")).TerminalPanel }));

export type WorkspaceHandle = { open: (kind: Tool) => void };

export type Tab = Destination & { id: string; title?: string; dirty?: boolean };

export type Layout = { tabs: Tab[]; active: string; dock?: string; recent: string[] };

export function fresh(): Layout {
  const id = crypto.randomUUID();
  return { tabs: [{ kind: "new", id }], active: id, recent: [] };
}

export function restore(key: string): Layout {
  try {
    const state = JSON.parse(sessionStorage.getItem(key) || "null") as Layout;
    if (state?.tabs.some((t) => t.id === state.active)) return state;
  } catch {
    /* Storage disabled */
  }
  return fresh();
}

export type Props = {
  ref: Ref<WorkspaceHandle>;
  threadId: string;
  visible: boolean;
  expanded: boolean;
  running: boolean;
  discovery: ReturnType<typeof usePortalDiscovery>;
  revision: string | null;
  startup?: string | null;
  onExpand: () => void;
  onClose: () => void;
  onAsk: (text: string) => void;
  onSend: (text: string) => void;
  onWake: () => Promise<void>;
  onSaved: () => void;
  review: ReactNode;
  findings: ReactNode;
  checks: ReactNode;
  pr: ReactNode;
  count: number;
};
