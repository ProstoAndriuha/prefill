import { useReaderClipboard } from "./useReaderClipboard";
import { useReaderState } from "./useReaderState";
import { useReaderLayout } from "./useReaderLayout";
import { useReaderMarks } from "./useReaderMarks";
import { useReaderPosition } from "./useReaderPosition";
import { useReaderNavigation } from "./useReaderNavigation";
import { useReaderShortcuts } from "./useReaderShortcuts";
import { useReaderControls } from "./useReaderControls";
import type { ReaderProps } from "./useReaderState";

export function useReaderController(props: ReaderProps) {
  const state = useReaderState({
    ...props,
  });
  const layout = useReaderLayout({
    ...props,
    ...state,
  });
  const marks = useReaderMarks({
    ...props,
    ...state,
    ...layout,
  });
  const position = useReaderPosition({
    ...props,
    ...state,
    ...layout,
    ...marks,
  });
  const navigation = useReaderNavigation({
    ...props,
    ...state,
    ...layout,
    ...marks,
    ...position,
  });
  const shortcuts = useReaderShortcuts({
    ...props,
    ...state,
    ...layout,
    ...marks,
    ...position,
    ...navigation,
  });
  const controls = useReaderControls({
    ...props,
    ...state,
    ...layout,
    ...marks,
    ...position,
    ...navigation,
    ...shortcuts,
  });
  const clipboard = useReaderClipboard();
  return {
    ...clipboard,
    ...props,
    ...state,
    ...layout,
    ...marks,
    ...position,
    ...navigation,
    ...shortcuts,
    ...controls,
  };
}
