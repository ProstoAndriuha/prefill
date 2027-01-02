import { useCodeShellState } from "./code-shell-state";
import { useCodeWorkspaceLayout } from "./code-workspace-layout";
import { useCodeThreadHistory } from "./code-thread-history";
import { useCodeLiveConnection } from "./code-live-connection";
import { useCodePromptDelivery } from "./code-prompt-delivery";
import { useCodeThreadActions } from "./code-thread-actions";
import { useCodeDerivedWorkspace } from "./code-derived-workspace";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
export function useCodeController(props: Pick<ShellProps, "me" | "onOpenSecurity">) {
  const shell = useCodeShellState({ ...props });
  const layout = useCodeWorkspaceLayout({ ...props, ...shell });
  const history = useCodeThreadHistory({ ...props, ...shell, ...layout });
  const connection = useCodeLiveConnection({ ...props, ...shell, ...layout, ...history });
  const delivery = useCodePromptDelivery({
    ...props,
    ...shell,
    ...layout,
    ...history,
    ...connection,
  });
  const actions = useCodeThreadActions({
    ...props,
    ...shell,
    ...layout,
    ...history,
    ...connection,
    ...delivery,
  });
  const workspace = useCodeDerivedWorkspace({
    ...props,
    ...shell,
    ...layout,
    ...history,
    ...connection,
    ...delivery,
    ...actions,
  });
  return {
    ...props,
    ...shell,
    ...layout,
    ...history,
    ...connection,
    ...delivery,
    ...actions,
    ...workspace,
  };
}
