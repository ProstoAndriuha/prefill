

import type { SheetEditorContext } from "./sheet-context";

export function SheetHeading({ ctx }: { ctx: SheetEditorContext }) {
  const { phone, error, fail, importInput, importTable, menuBtn } = ctx;
  return (
    <>

<input
        ref={importInput}
        type="file"
        accept=".csv,.tsv,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        hidden
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void importTable(file);
        }}
      />
{error && (
        <div role="alert">
          {error}{" "}
          <button type="button" onClick={() => fail("")}>
            Dismiss
          </button>
        </div>
      )}
{!phone && (
        <div className="editor-menubar sheet-menubar" role="group" aria-label="Spreadsheet menus">
          {menuBtn("file", "File")}
          {menuBtn("edit", "Edit")}
          {menuBtn("view", "View")}
          {menuBtn("insert", "Insert")}
          {menuBtn("format", "Format")}
          {menuBtn("data", "Data")}
          {menuBtn("help", "Help")}
        </div>
      )}
    </>
  );
}
