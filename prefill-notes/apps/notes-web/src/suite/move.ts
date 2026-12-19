/** A folder tree as the Drive views see it: each node names its parent, and the root is "". */
export interface MoveNode {
  id: string;
  parent: string;
}

/**
 * True when moving the checked items under `target` would put a folder inside itself.
 *
 * Walks `target` up to the root: a checked id anywhere on that path is the target itself or one of
 * its ancestors, so the move would detach the subtree from the Drive. The root (`""`) never matches.
 */
export function moveWouldCycle(nodes: readonly MoveNode[], checked: ReadonlySet<string>, target: string): boolean {
  const parents = new Map(nodes.map((node) => [node.id, node.parent]));
  const seen = new Set<string>();
  let at = target;
  while (at && !seen.has(at)) {
    if (checked.has(at)) return true;
    seen.add(at);
    at = parents.get(at) ?? "";
  }
  return false;
}
