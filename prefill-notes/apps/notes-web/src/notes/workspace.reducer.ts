import { type Workspace, type Action, MAX_GROUPS, type Node } from "./workspace.model.ts";
import { findLeaf, update, withTab, leaves, splitOff, focusedLeaf, tidy, without, remember } from "./workspace.tree.ts";
import { resizeNode } from "./workspace.storage.ts";

export function reduce(w: Workspace, a: Action): Workspace {
  switch (a.type) {
    case "focus":
      return a.group === w.focus || !findLeaf(w, a.group) ? w : { ...w, focus: a.group };

    case "activate":
      return { ...update(w, a.group, (l) => (l.tabs.includes(a.page) ? { ...l, active: a.page } : l)), focus: a.group };

    case "open": {
      const group = a.group && findLeaf(w, a.group) ? a.group : w.focus;
      return { ...update(w, group, (l) => withTab(l, a.page)), focus: group };
    }

    case "openSide": {
      const order = leaves(w.root);
      const i = order.findIndex((l) => l.id === w.focus);
      const next = order[i + 1] ?? (order.length >= MAX_GROUPS ? order[0] : undefined);
      if (next && next.id !== w.focus) return { ...update(w, next.id, (l) => withTab(l, a.page)), focus: next.id };
      if (order.length >= MAX_GROUPS) return reduce(w, { type: "open", page: a.page });
      return splitOff(w, { type: "split", group: w.focus, edge: "right", id: a.id, page: a.page });
    }

    case "cycle":
    case "nth": {
      const l = focusedLeaf(w);
      if (!l.tabs.length) return w;
      const i = l.active ? l.tabs.indexOf(l.active) : -1;
      const to = a.type === "cycle" ? (i + a.delta + l.tabs.length) % l.tabs.length : Math.min(a.n, l.tabs.length - 1);
      return update(w, l.id, (x) => ({ ...x, active: x.tabs[to] }));
    }

    case "close": {
      const l = findLeaf(w, a.group);
      if (!l || !l.tabs.includes(a.page)) return w;
      return tidy({ ...update(w, a.group, (x) => without(x, a.page)), closed: remember(w.closed, [a.page]) });
    }

    case "closeOthers":
    case "closeRight":
    case "closeAll": {
      const l = findLeaf(w, a.group);
      if (!l) return w;
      const at = a.type === "closeAll" ? -1 : l.tabs.indexOf(a.page);
      if (a.type !== "closeAll" && at < 0) return w;
      const gone = l.tabs.filter((t, i) => {
        if (l.pinned.includes(t)) return false; // pinned tabs stay
        if (a.type === "closeAll") return true;
        return a.type === "closeOthers" ? t !== a.page : i > at;
      });
      if (!gone.length) return w;
      return tidy({ ...update(w, a.group, (x) => gone.reduce(without, x)), closed: remember(w.closed, gone) });
    }

    case "pin": {
      return update(w, a.group, (l) => {
        if (!l.tabs.includes(a.page) || l.pinned.includes(a.page) === a.pinned) return l;
        const rest = l.tabs.filter((t) => t !== a.page);
        const pinned = a.pinned ? [...l.pinned, a.page] : l.pinned.filter((t) => t !== a.page);
        rest.splice(a.pinned ? l.pinned.length : pinned.length, 0, a.page);
        return { ...l, tabs: rest, pinned };
      });
    }

    case "split":
      return splitOff(w, a);

    case "move": {
      const from = findLeaf(w, a.from);
      const to = findLeaf(w, a.to);
      if (!from || !to || !from.tabs.includes(a.page)) return w;
      if (from.id === to.id) {
        const tabs = from.tabs.filter((t) => t !== a.page);
        const pinned = from.pinned.includes(a.page);
        let i = a.index ?? from.tabs.length;
        if (from.tabs.indexOf(a.page) < i) i--;
        i = pinned ? Math.min(i, from.pinned.length - 1) : Math.max(i, from.pinned.length);
        tabs.splice(Math.max(0, Math.min(i, tabs.length)), 0, a.page);
        return { ...update(w, from.id, (l) => ({ ...l, tabs, active: a.page })), focus: from.id };
      }
      const out = update(w, from.id, (l) => without(l, a.page));
      return tidy({ ...update(out, to.id, (l) => withTab(l, a.page, a.index)), focus: to.id });
    }

    case "resize":
      return { ...w, root: resizeNode(w.root, a.split, a.sizes) };

    case "single": {
      const all = leaves(w.root);
      const pinned = [...new Set(all.flatMap((l) => l.pinned))];
      const tabs = [...new Set([...pinned, ...all.flatMap((l) => l.tabs)])];
      const leaf = focusedLeaf(w);
      return { ...w, root: { ...leaf, tabs, pinned, active: leaf.active ?? tabs[0] ?? null } };
    }
    case "equalize": {
      const eq = (n: Node): Node => (n.kind === "leaf" ? n : { ...n, sizes: n.children.map(() => 1 / n.children.length), children: n.children.map(eq) });
      return { ...w, root: eq(w.root) };
    }

    case "reopen": {
      const l = focusedLeaf(w);
      const page = w.closed.find((p) => !l.tabs.includes(p));
      if (!page) return w;
      return { ...update(w, l.id, (x) => withTab(x, page)), closed: w.closed.filter((p) => p !== page) };
    }

    case "prune": {
      let changed = false;
      const clean = (n: Node): Node => {
        if (n.kind === "split") return { ...n, children: n.children.map(clean) };
        const gone = n.tabs.filter((t) => !a.exists.has(t));
        if (!gone.length) return n;
        changed = true;
        return gone.reduce(without, n);
      };
      const closed = w.closed.filter((p) => a.exists.has(p));
      const root = clean(w.root);
      if (!changed && closed.length === w.closed.length) return w;
      return tidy({ ...w, root, closed });
    }
  }
}
