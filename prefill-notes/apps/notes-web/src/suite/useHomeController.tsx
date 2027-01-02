import { useHomePreferences } from "./useHomePreferences";
import { useHomeLibrary } from "./useHomeLibrary";
import { useHomeActivity } from "./useHomeActivity";
import { useHomeActions } from "./useHomeActions";
import { useHomePanels } from "./useHomePanels";
import { useHomeLayout } from "./useHomeLayout";
import type { HomeProps } from "./useHomePreferences";

export function useHomeController(input: Omit<HomeProps, "search"> & { search?: string }) {
  const props: HomeProps = { ...input, search: input.search ?? "" };
  const preferences = useHomePreferences({
    ...props,
  });
  const library = useHomeLibrary({
    ...props,
    ...preferences,
  });
  const activity = useHomeActivity({
    ...props,
    ...preferences,
    ...library,
  });
  const actions = useHomeActions({
    ...props,
    ...preferences,
    ...library,
    ...activity,
  });
  const panels = useHomePanels({
    ...props,
    ...preferences,
    ...library,
    ...activity,
    ...actions,
  });
  const layout = useHomeLayout({
    ...props,
    ...preferences,
    ...library,
    ...activity,
    ...actions,
    ...panels,
  });
  return {
    ...props,
    ...preferences,
    ...library,
    ...activity,
    ...actions,
    ...panels,
    ...layout,
  };
}
