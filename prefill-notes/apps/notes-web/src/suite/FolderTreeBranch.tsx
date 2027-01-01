import { ChevronIcon } from "./bits";
import { PIXEL_ICON_NAMES, PixelIcon } from "../screens/PageBits";
import { BrowserNavIcon } from "./BrowserIcons";
import type { Item } from "./storage";

/** Recursive collapsible folder tree for the Drive sidebar. */
export function FolderTreeBranch({
  parentId,
  depth,
  foldersByParent,
  expandedFolders,
  activeFolder,
  onToggle,
  onOpen,
  dropProps,
}: {
  parentId: string;
  depth: number;
  foldersByParent: Map<string, Item[]>;
  expandedFolders: Set<string>;
  activeFolder: string;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  dropProps: (targetId: string) => Record<string, unknown>;
}) {
  const nodes = foldersByParent.get(parentId) ?? [];
  if (!nodes.length) return null;
  return (
    <>
      {nodes.map((f) => {
        const hasChildren = (foldersByParent.get(f.id)?.length ?? 0) > 0;
        const expanded = expandedFolders.has(f.id);
        return (
          <div key={f.id} role="treeitem" aria-expanded={hasChildren ? expanded : undefined}>
            <div
              className="folder-tree-row"
              data-on={activeFolder === f.id}
              style={{ ["--depth" as string]: depth }}
              {...(dropProps(f.id) as Record<string, unknown>)}
            >
              {hasChildren ? (
                <button
                  type="button"
                  className="folder-tree-toggle"
                  aria-label={expanded ? `Collapse ${f.data.name}` : `Expand ${f.data.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggle(f.id);
                  }}
                >
                  <ChevronIcon dir={expanded ? "down" : "right"} size={12} />
                </button>
              ) : (
                <span className="folder-tree-spacer" aria-hidden="true" />
              )}
              <button
                type="button"
                className="folder-tree-link"
                aria-current={activeFolder === f.id ? "page" : undefined}
                onClick={() => onOpen(f.id)}
              >
                {f.data.icon && PIXEL_ICON_NAMES.includes(f.data.icon) ? (
                  <span style={f.data.color ? { color: f.data.color } : undefined} className="folder-ico">
                    <PixelIcon name={f.data.icon} size={14} />
                  </span>
                ) : (
                  <span style={f.data.color ? { color: f.data.color } : undefined} className="folder-ico">
                    <BrowserNavIcon name="folder" />
                  </span>
                )}
                <span className="folder-tree-name">{f.data.name}</span>
              </button>
            </div>
            {hasChildren && expanded && (
              <div role="group">
                <FolderTreeBranch
                  parentId={f.id}
                  depth={depth + 1}
                  foldersByParent={foldersByParent}
                  expandedFolders={expandedFolders}
                  activeFolder={activeFolder}
                  onToggle={onToggle}
                  onOpen={onOpen}
                  dropProps={dropProps}
                />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
