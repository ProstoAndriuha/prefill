export const documentAccept = ".docx,.odt,.html,.htm,.md,.markdown,.txt";
export const spreadsheetAccept = ".xlsx,.ods,.csv,.tsv";
export const importLimit = 10 * 1024 * 1024;

export function workspaceFileType(name: string): "docs" | "sheets" | null {
  if (/\.(docx|odt|html|htm|md|markdown|txt)$/i.test(name)) return "docs";
  if (/\.(xlsx|ods|csv|tsv)$/i.test(name)) return "sheets";
  return null;
}

export function validateWorkspaceFile(file: Pick<File, "name" | "size">, type: "docs" | "sheets") {
  if (workspaceFileType(file.name) !== type) {
    if (/\.(gdoc|gsheet)$/i.test(file.name)) throw Error("Google Workspace shortcut files contain a link. In Google Docs or Sheets, download the file as Word (.docx) or Excel (.xlsx), then open the export here.");
    throw Error(type === "docs" ? "Choose a DOCX, ODT, HTML, Markdown or TXT document." : "Choose an XLSX, ODS, CSV or TSV spreadsheet.");
  }
  if (file.size > importLimit) throw Error("Choose a file under 10 MB.");
}
