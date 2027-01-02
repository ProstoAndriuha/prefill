import { useShellWorkspace } from "./useShellWorkspace";
import { useShellNavigation } from "./useShellNavigation";
import { useShellFiles } from "./useShellFiles";
import { useShellCommands } from "./useShellCommands";
import { useShellShortcuts } from "./useShellShortcuts";
import type { ShellProps } from "./useShellWorkspace";

export function useShellController(props: ShellProps) {
  const workspace = useShellWorkspace({
    ...props,
  });
  const navigation = useShellNavigation({
    ...props,
    ...workspace,
  });
  const files = useShellFiles({
    ...props,
    ...workspace,
    ...navigation,
  });
  const commands = useShellCommands({
    ...props,
    ...workspace,
    ...navigation,
    ...files,
  });
  const shortcuts = useShellShortcuts({
    ...props,
    ...workspace,
    ...navigation,
    ...files,
    ...commands,
  });
  return {
    ...props,
    ...workspace,
    ...navigation,
    ...files,
    ...commands,
    ...shortcuts,
  };
}
