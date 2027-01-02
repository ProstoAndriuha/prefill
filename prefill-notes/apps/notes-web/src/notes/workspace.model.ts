
export type Leaf = {
  kind: "leaf";
  id: string;
  tabs: string[];
  active: string | null;
  /** Pinned tabs, always the first ones in `tabs`. */
  pinned: string[];
};

export type Split = { kind: "split"; id: string; dir: "row" | "col"; children: Node[]; sizes: number[] };

export type Node = Leaf | Split;

export type Workspace = {
  root: Node;
  focus: string;
  /** Page ids closed most recently first, for "reopen closed tab". */
  closed: string[];
};

export type Edge = "left" | "right" | "top" | "bottom";

export const MAX_GROUPS = 6;

export const MAX_CLOSED = 20;

export const MAX_DEPTH = 6;

export type Action =
  | { type: "open"; page: string; group?: string }
  | { type: "openSide"; page: string; id: string }
  | { type: "activate"; group: string; page: string }
  | { type: "focus"; group: string }
  | { type: "cycle"; delta: number }
  | { type: "nth"; n: number }
  | { type: "close"; group: string; page: string }
  | { type: "closeOthers"; group: string; page: string }
  | { type: "closeRight"; group: string; page: string }
  | { type: "closeAll"; group: string }
  | { type: "pin"; group: string; page: string; pinned: boolean }
  /** Put a page in a new group beside `group`. With `from` it is moved there, otherwise copied. */
  | { type: "split"; group: string; edge: Edge; id: string; page?: string; from?: string }
  | { type: "move"; page: string; from: string; to: string; index?: number }
  | { type: "resize"; split: string; sizes: number[] }
  | { type: "single" }
  | { type: "equalize" }
  | { type: "reopen" }
  | { type: "prune"; exists: Set<string> };
