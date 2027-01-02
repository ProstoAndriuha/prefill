import "@ironcalc/workbook/style.css";
import "./sheets-polish.css";
import { useState, useEffect } from "react";
import { init } from "@ironcalc/workbook";
import { Model } from "@ironcalc/wasm-xlsx";
import { initialize, openWorkbook, sheetValues, type WorkbookData } from "./workbook";
import { csv } from "./grid";
import { download } from "./storage";
import { Canvas } from "./sheet-canvas";
import { downloadSelection } from "./sheet-format";
import { useSheetSession } from "./useSheetSession";
import { useSheetInteraction } from "./useSheetInteraction";
import { useSheetDataActions } from "./useSheetDataActions";
import { useSheetKeyboard } from "./useSheetKeyboard";
import { useSheetWorkbookActions } from "./useSheetWorkbookActions";
import { useSheetFormatting } from "./useSheetFormatting";
import { useSheetFileActions } from "./useSheetFileActions";
import { useSheetTableActions } from "./useSheetTableActions";
import { useSheetMenus } from "./useSheetMenus";
import { SheetHeading } from "./SheetHeading";
import { SheetQuickTools } from "./SheetQuickTools";
import { SheetColorTools } from "./SheetColorTools";
import { SheetAlignmentTools } from "./SheetAlignmentTools";
import { SheetInsertTools } from "./SheetInsertTools";
import { SheetNotices } from "./SheetNotices";
import { SheetStage } from "./SheetStage";
import { SheetFooter } from "./SheetFooter";

export type ExportFormat = "xlsx" | "csv" | "selection-csv" | "png";

export type SheetsApi = {
  exportFile: (format: ExportFormat) => void;
  addView: (action: "ascending" | "descending" | "matching") => void;
  openVisualize: () => void;
  newSheet: () => void;
};
export default function Sheets({ data, change, register }: {
  data: WorkbookData & { name: string };
  change: (bytes: string) => void;
  register?: (api: SheetsApi | null) => void;
}) {
  const session = useSheetSession(data, change);
  if (!session.model) return <p role="status" className="p-4">{session.error || "Opening spreadsheet…"}</p>;
  return <SheetEditor session={{ ...session, model: session.model }} register={register} />;
}

function SheetEditor({ session, register }: {
  session: import("./sheet-context").SheetEditorInput;
  register?: (api: SheetsApi | null) => void;
}) {
  const interaction = useSheetInteraction(session);
  const interactionContext = { ...session, ...interaction };
  const dataActions = useSheetDataActions(interactionContext);
  const dataContext = { ...interactionContext, ...dataActions };
  useSheetKeyboard(dataContext);
  const workbookActions = useSheetWorkbookActions(dataContext, register);
  const workbookContext = { ...dataContext, ...workbookActions };
  const formatting = useSheetFormatting(workbookContext);
  const formattingContext = { ...workbookContext, ...formatting };
  const fileActions = useSheetFileActions(formattingContext);
  const fileContext = { ...formattingContext, ...fileActions };
  const tableActions = useSheetTableActions(fileContext);
  const tableContext = { ...fileContext, ...tableActions };
  const menus = useSheetMenus(tableContext);
  const ctx = { ...tableContext, ...menus };
  const { phone, mobileView } = ctx;
  return (
    <>
<SheetHeading ctx={ctx} />
{!phone && mobileView === "grid" && (<div className="tools sheet-toolbar" role="toolbar" aria-label="Spreadsheet tools">
<SheetQuickTools ctx={ctx} />
<SheetColorTools ctx={ctx} />
<SheetAlignmentTools ctx={ctx} />
<SheetInsertTools ctx={ctx} />
</div>)}
<SheetNotices ctx={ctx} />
<SheetStage ctx={ctx} />
<SheetFooter ctx={ctx} />
    </>
  );
}

export function SheetsView({ data }: { data: WorkbookData & { name: string } }) {
  const [model, setModel] = useState<Model>();
  const [error, fail] = useState("");
  useEffect(() => {
    let closed = false;
    let book: Model | undefined;
    void initialize()
      .then(() => init())
      .then(() => {
        if (closed) return;
        book = openWorkbook(data);
        book.flushSendQueue();
        setModel(book);
      })
      .catch(() => fail("Could not open this workbook."));
    return () => {
      closed = true;
      book?.free();
    };
  }, []);
  if (!model) return <p role="status">{error || "Opening spreadsheet…"}</p>;
  function exportFile(format: "xlsx" | "csv") {
    if (!model) return;
    try {
      if (format === "xlsx") {
        download(
          data.name + ".xlsx",
          new Blob([new Uint8Array(model.toXlsx())], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          }),
        );
      } else {
        const sheet = model.getSelectedSheet();
        download(
          model.getWorksheetsProperties()[sheet].name + ".csv",
          new Blob([csv(sheetValues(model, sheet))], { type: "text/csv" }),
        );
      }
    } catch {
      fail("Could not export this workbook.");
    }
  }
  return (
    <>
      {error && (
        <div role="alert">
          {error}{" "}
          <button type="button" onClick={() => fail("")}>
            Dismiss
          </button>
        </div>
      )}
      <div className="tools sheet-actions sheet-view-actions">
        <span className="view-badge">Read only</span>
        <button type="button" onClick={() => exportFile("xlsx")}>
          Download XLSX
        </button>
        <button type="button" onClick={() => exportFile("csv")}>
          Download values · CSV
        </button>
        <button type="button" onClick={() => void downloadSelection(model, "selection-csv", fail)}>
          Download selection · CSV
        </button>
        <button type="button" onClick={() => void downloadSelection(model, "png", fail)}>
          Download selection · PNG
        </button>
      </div>
      <Canvas model={model} canEdit={false} />
    </>
  );
}
