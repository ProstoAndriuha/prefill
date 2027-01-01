import { useShareDialogState, type ShareDialogInput } from "./useShareDialogState";
import { shareDialogActions } from "./shareDialogActions";
import { shareDialogPeopleActions } from "./shareDialogPeopleActions";

export function useShareDialogController(input: ShareDialogInput) {
  const state = useShareDialogState(input.item);
  const sharing = shareDialogActions(state, input);
  const people = shareDialogPeopleActions(state, input);
  return { ...state, ...sharing, ...people, item: input.item, onClose: input.onClose };
}
