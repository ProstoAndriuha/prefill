import type { Model } from "@ironcalc/wasm-xlsx";
import type { useSheetSession } from "./useSheetSession";
import type { useSheetInteraction } from "./useSheetInteraction";
import type { useSheetDataActions } from "./useSheetDataActions";
import type { useSheetWorkbookActions } from "./useSheetWorkbookActions";
import type { useSheetFormatting } from "./useSheetFormatting";
import type { useSheetFileActions } from "./useSheetFileActions";
import type { useSheetTableActions } from "./useSheetTableActions";
import type { useSheetMenus } from "./useSheetMenus";

export type SheetEditorInput = Omit<ReturnType<typeof useSheetSession>, "model"> & { model: Model };
export type SheetInteractionInput = SheetEditorInput;
export type SheetDataInput = SheetInteractionInput & ReturnType<typeof useSheetInteraction> & ReturnType<typeof useSheetDataActions>;
export type SheetWorkbookInput = SheetDataInput;
export type SheetFormattingInput = SheetWorkbookInput & ReturnType<typeof useSheetWorkbookActions>;
export type SheetFileInput = SheetFormattingInput & ReturnType<typeof useSheetFormatting>;
export type SheetTableInput = SheetFileInput & ReturnType<typeof useSheetFileActions>;
export type SheetMenuInput = SheetTableInput & ReturnType<typeof useSheetTableActions>;
export type SheetEditorContext = SheetMenuInput & ReturnType<typeof useSheetMenus>;
