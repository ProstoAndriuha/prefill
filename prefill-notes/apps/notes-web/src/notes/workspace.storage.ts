import { type Node, type Workspace, MAX_DEPTH, MAX_GROUPS, MAX_CLOSED } from "./workspace.model.ts";
import { leaves } from "./workspace.tree.ts";

export function resizeNode(n: Node, id: string, sizes: number[]): Node {
  if (n.kind === "leaf") return n;
  if (n.id === id) {
    if (sizes.length !== n.children.length || sizes.some((s) => !(s > 0))) return n;
    const total = sizes.reduce((a, b) => a + b, 0);
    return { ...n, sizes: sizes.map((s) => s / total) };
  }
  return { ...n, children: n.children.map((c) => resizeNode(c, id, sizes)) };
}

// ── saving the layout between visits (page ids only, nothing readable)

export function parseWorkspace(text: string | null): Workspace | null {
  if (!text) return null;
  try {
    const seen = new Set<string>();
    const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 100;
    const read = (v: any, depth: number): Node | null => {
      if (!v || typeof v !== "object" || depth > MAX_DEPTH || !str(v.id) || seen.has(v.id)) return null;
      seen.add(v.id);
      if (v.kind === "leaf") {
        if (!Array.isArray(v.tabs) || !v.tabs.every(str)) return null;
        const unique = [...new Set<string>(v.tabs)];
        const pinned = unique.filter((t) => Array.isArray(v.pinned) && v.pinned.includes(t));
        const tabs = [...pinned, ...unique.filter((t) => !pinned.includes(t))];
        return { kind: "leaf", id: v.id, tabs, pinned, active: tabs.includes(v.active) ? v.active : (tabs[0] ?? null) };
      }
      if (v.kind === "split" && (v.dir === "row" || v.dir === "col") && Array.isArray(v.children) && v.children.length >= 2) {
        const children = v.children.map((c: unknown) => read(c, depth + 1));
        if (children.some((c: Node | null) => !c)) return null;
        const ok = Array.isArray(v.sizes) && v.sizes.length === children.length && v.sizes.every((s: unknown) => typeof s === "number" && s > 0);
        const sizes: number[] = ok ? (v.sizes as number[]) : children.map(() => 1);
        const total = sizes.reduce((a: number, b: number) => a + b, 0);
        return { kind: "split", id: v.id, dir: v.dir, children, sizes: sizes.map((s) => s / total) };
      }
      return null;
    };
    const raw = JSON.parse(text);
    const root = read(raw?.root, 0);
    if (!root || leaves(root).length > MAX_GROUPS) return null;
    const ids = leaves(root).map((l) => l.id);
    const closed = Array.isArray(raw.closed) ? raw.closed.filter(str).slice(0, MAX_CLOSED) : [];
    return { root, focus: ids.includes(raw.focus) ? raw.focus : ids[0], closed };
  } catch {
    return null;
  }
}
