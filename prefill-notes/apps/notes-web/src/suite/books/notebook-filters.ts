export type NotebookFilterState = {
  file: string;
  tag: string;
  page: string;
  q: string;
  kind: string;
  color: string;
  top: number;
};

export function hasActiveNotebookFilters(
  state: Pick<NotebookFilterState, "file" | "tag" | "page" | "kind" | "color">,
  inReader: boolean,
): boolean {
  return Boolean((!inReader && state.file) || state.tag || state.page || state.kind || state.color);
}

export function resetNotebookFilters(state: NotebookFilterState): NotebookFilterState {
  return {
    ...state,
    file: "",
    tag: "",
    page: "",
    kind: "",
    color: "",
  };
}
