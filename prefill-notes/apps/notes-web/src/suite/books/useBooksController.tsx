import { useBooksState } from "./useBooksState";
import { useBooksLibrary } from "./useBooksLibrary";
import { useBooksUpload } from "./useBooksUpload";
import { useBooksAcquisition } from "./useBooksAcquisition";
import { useBooksNavigation } from "./useBooksNavigation";
import { useBooksCards } from "./useBooksCards";
import type { BooksProps } from "./useBooksState";

export function useBooksController(props: BooksProps) {
  const state = useBooksState({
    ...props,
  });
  const library = useBooksLibrary({
    ...props,
    ...state,
  });
  const upload = useBooksUpload({
    ...props,
    ...state,
    ...library,
  });
  const acquisition = useBooksAcquisition({
    ...props,
    ...state,
    ...library,
    ...upload,
  });
  const navigation = useBooksNavigation({
    ...props,
    ...state,
    ...library,
    ...upload,
    ...acquisition,
  });
  const cards = useBooksCards({
    ...props,
    ...state,
    ...library,
    ...upload,
    ...acquisition,
    ...navigation,
  });
  return {
    ...props,
    ...state,
    ...library,
    ...upload,
    ...acquisition,
    ...navigation,
    ...cards,
  };
}
