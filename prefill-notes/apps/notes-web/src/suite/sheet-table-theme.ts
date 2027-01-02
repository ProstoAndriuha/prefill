



export interface TableTheme {
  id: string;
  name: string;
  headerBg: string;
  headerText: string;
  stripeBg: string;
  bodyBg: string;
  borderColor: string;
  totalBg: string;
}

export const TABLE_THEMES: readonly TableTheme[] = [
  {
    id: "green",
    name: "Forest",
    headerBg: "#137333",
    headerText: "#ffffff",
    stripeBg: "#f1f8f3",
    bodyBg: "#ffffff",
    borderColor: "#b7dfc2",
    totalBg: "#e6f4ea",
  },
  {
    id: "blue",
    name: "Ocean",
    headerBg: "#1a73e8",
    headerText: "#ffffff",
    stripeBg: "#f1f6fe",
    bodyBg: "#ffffff",
    borderColor: "#bed6fb",
    totalBg: "#e8f0fe",
  },
  {
    id: "slate",
    name: "Slate",
    headerBg: "#3c4043",
    headerText: "#ffffff",
    stripeBg: "#f8f9fa",
    bodyBg: "#ffffff",
    borderColor: "#dadce0",
    totalBg: "#eef0f2",
  },
  {
    id: "amber",
    name: "Amber",
    headerBg: "#b06000",
    headerText: "#ffffff",
    stripeBg: "#fef7ec",
    bodyBg: "#ffffff",
    borderColor: "#f6d5a3",
    totalBg: "#fef0d7",
  },
  {
    id: "purple",
    name: "Violet",
    headerBg: "#7627bb",
    headerText: "#ffffff",
    stripeBg: "#f7f2fc",
    bodyBg: "#ffffff",
    borderColor: "#d9c2f0",
    totalBg: "#efe5fa",
  },
  {
    id: "minimal",
    name: "Minimal",
    headerBg: "#eef1f4",
    headerText: "#202124",
    stripeBg: "#f9fafb",
    bodyBg: "#ffffff",
    borderColor: "#d0d5dd",
    totalBg: "#f2f4f7",
  },
] as const;

export function getTableTheme(id: string): TableTheme {
  return TABLE_THEMES.find((t) => t.id === id) ?? TABLE_THEMES[0];
}

export interface TableOptions {
  themeId: string;
  hasHeader: boolean;
  bandedRows: boolean;
  totalRow: boolean;
  autoFit?: boolean;
}

export interface CreateTableOptions extends TableOptions {
  rows: number;
  cols: number;
  headers?: string[];
}
