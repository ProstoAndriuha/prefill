import { type Leaf, type Workspace, type Node, MAX_CLOSED, type Edge, type Action, MAX_GROUPS } from "./workspace.model.ts";

const emptyLeaf = (id: string): Leaf => ({ kind: "leaf", id, tabs: [], active: null, pinned: [] });

export function initialWorkspace(id: string): Workspace {
  return { root: emptyLeaf(id), focus: id, closed: [] };
}

// ── reading the tree

export function leaves(n: Node): Leaf[] {
  return n.kind === "leaf" ? [n] : n.children.flatMap(leaves);
}

export const findLeaf = (w: Workspace, id: string) => leaves(w.root).find((l) => l.id === id);

export const focusedLeaf = (w: Workspace): Leaf => findLeaf(w, w.focus) ?? leaves(w.root)[0];

export const activePage = (w: Workspace): string | null => focusedLeaf(w).active;

export const leafCount = (w: Workspace) => leaves(w.root).length;

// ── editing it

function mapLeaf(n: Node, id: string, fn: (l: Leaf) => Leaf): Node {
  if (n.kind === "leaf") return n.id === id ? fn(n) : n;
  return { ...n, children: n.children.map((c) => mapLeaf(c, id, fn)) };
}

export const update = (w: Workspace, id: string, fn: (l: Leaf) => Leaf): Workspace => ({ ...w, root: mapLeaf(w.root, id, fn) });

/** Remove a tab, picking the neighbour as the new active tab if it was the active one. */
export function without(l: Leaf, page: string): Leaf {
  const i = l.tabs.indexOf(page);
  if (i < 0) return l;
  const tabs = l.tabs.filter((t) => t !== page);
  const active = l.active === page ? (tabs[Math.min(i, tabs.length - 1)] ?? null) : l.active;
  return { ...l, tabs, active, pinned: l.pinned.filter((t) => t !== page) };
}

export function withTab(l: Leaf, page: string, at?: number): Leaf {
  if (l.tabs.includes(page)) return { ...l, active: page };
  const afterActive = l.active ? l.tabs.indexOf(l.active) + 1 : l.tabs.length;
  const i = Math.min(l.tabs.length, Math.max(at ?? afterActive, l.pinned.length));
  const tabs = [...l.tabs];
  tabs.splice(i, 0, page);
  return { ...l, tabs, active: page };
}

export const remember = (closed: string[], pages: string[]): string[] =>
  [...pages.slice().reverse(), ...closed.filter((p) => !pages.includes(p))].slice(0, MAX_CLOSED);

/** Drop empty groups, collapse splits with one child, merge splits of the same direction. */
function norm(n: Node): Node | null {
  if (n.kind === "leaf") return n.tabs.length ? n : null;
  const kids: Node[] = [];
  const sizes: number[] = [];
  n.children.forEach((c, i) => {
    const m = norm(c);
    if (!m) return;
    const s = n.sizes[i] > 0 ? n.sizes[i] : 1 / n.children.length;
    if (m.kind === "split" && m.dir === n.dir) {
      m.children.forEach((g, k) => {
        kids.push(g);
        sizes.push(s * m.sizes[k]);
      });
    } else {
      kids.push(m);
      sizes.push(s);
    }
  });
  if (kids.length === 0) return null;
  if (kids.length === 1) return kids[0];
  const total = sizes.reduce((a, b) => a + b, 0);
  return { ...n, children: kids, sizes: sizes.map((s) => s / total) };
}

/** Tidy the tree after an edit; if the focused group vanished, focus the one that took its place. */
export function tidy(w: Workspace): Workspace {
  const before = leaves(w.root).map((l) => l.id);
  const root = norm(w.root) ?? emptyLeaf(w.focus);
  const ids = leaves(root).map((l) => l.id);
  const focus = ids.includes(w.focus) ? w.focus : ids[Math.min(Math.max(0, before.indexOf(w.focus)), ids.length - 1)];
  return { ...w, root, focus };
}

function insertBeside(root: Node, target: string, leaf: Leaf, edge: Edge): Node {
  const dir = edge === "left" || edge === "right" ? "row" : "col";
  const before = edge === "left" || edge === "top";
  const walk = (n: Node): Node => {
    if (n.kind === "leaf") {
      return n.id !== target
        ? n
        : { kind: "split", id: `${leaf.id}:split`, dir, children: before ? [leaf, n] : [n, leaf], sizes: [0.5, 0.5] };
    }
    const i = n.children.findIndex((c) => c.kind === "leaf" && c.id === target);
    if (i >= 0 && n.dir === dir) {
      const half = n.sizes[i] / 2;
      return {
        ...n,
        children: n.children.flatMap((c, j) => (j === i ? (before ? [leaf, c] : [c, leaf]) : [c])),
        sizes: n.sizes.flatMap((s, j) => (j === i ? [half, half] : [s])),
      };
    }
    return { ...n, children: n.children.map(walk) };
  };
  return walk(root);
}

export function splitOff(w: Workspace, a: Extract<Action, { type: "split" }>): Workspace {
  const src = findLeaf(w, a.group);
  const page = a.page ?? src?.active;
  if (!src || !page) return w;
  const moving = a.from ? findLeaf(w, a.from) : undefined;
  // dragging the only tab of a group to its own edge changes nothing
  if (moving && moving.id === src.id && moving.tabs.length === 1) return w;
  // a move out of a one-tab group frees a slot, so only count leaves that would remain
  const frees = moving && moving.tabs.length === 1 ? 1 : 0;
  if (leafCount(w) - frees >= MAX_GROUPS) return w;
  let next = w;
  if (moving) next = update(next, moving.id, (l) => without(l, page));
  const leaf: Leaf = { kind: "leaf", id: a.id, tabs: [page], active: page, pinned: [] };
  return tidy({ ...next, root: insertBeside(next.root, a.group, leaf, a.edge), focus: a.id });
}
