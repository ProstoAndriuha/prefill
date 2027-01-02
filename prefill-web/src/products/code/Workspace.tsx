import { useWorkspaceController } from "./useWorkspaceController";
import { WorkspaceView } from "./WorkspaceView";
import type { Props } from "./workspace-tools";
export type { WorkspaceHandle } from "./workspace-tools";
export function Workspace(props: Props) {
 const controller = useWorkspaceController(props);
 if (!props.visible && !controller.opened) return null;
 return <WorkspaceView c={controller} />;
}
